// piopio-sim: touches, keys and buttons for one simulator (docs/spec/68 S3), through Xcode's own SimulatorKit, with no
// window and no permission. The engine starts one per device and keeps it running:
//
//   piopio-sim <device UDID or name> [<developer dir>]
//
// It answers one line when it's ready, then one line per command it reads on stdin:
//
//   ready <width> <height> <mode>       the screen in pixels; mode is how touches are built (below)
//   tap <x> <y>                         a point as fractions of the screen (0…1, from the top left)
//   swipe <x1> <y1> <x2> <y2> <ms>      a drag from one point to another, in about that many milliseconds
//   key <usage> [shift|command]         a keyboard key by its HID usage (a = 4, return = 40)
//   button <home|lock|side|siri>        a hardware button
//   → ok | error <why>
//
// SimulatorKit is private and changes between Xcodes, so nothing about it is assumed (spec 68 S1 and S3):
// - the developer folder is the one given (the engine passes xcode-select's), and SimulatorKit is looked for where
//   each Xcode keeps it: Contents/SharedFrameworks (Xcode 27) or Contents/Developer/Library/PrivateFrameworks (older);
// - the HID client is SimulatorKit.SimDeviceLegacyHIDClient, or SimDeviceLegacyHIDClient in Xcodes before its Swift
//   rewrite;
// - a touch is what IndigoHIDMessageForMouseNSEvent makes, sent as it comes when it already holds both of the payloads a
//   touch needs (Xcode 27.3: two payloads of 0xa0 bytes), or with the second one added, as idb does, when it holds one.
//   Where the fractions go is found by looking for them, not by a struct of one Xcode. "complete" or "assembled" in the
//   ready line says which; an Xcode whose messages don't hold the fractions at all is refused before any tap.
#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
#include <dlfcn.h>
#include <mach/mach_time.h>
#include <malloc/malloc.h>
#include <objc/message.h>
#include <stdio.h>

typedef void *(*MouseFn)(CGPoint *, CGPoint *, unsigned int, NSEventType, CGSize, unsigned int);
typedef void *(*KeyFn)(unsigned int, unsigned int);
typedef void *(*ButtonFn)(unsigned int, unsigned int, unsigned int);

static id client;
static MouseFn mouseFn;
static KeyFn keyFn;
static ButtonFn buttonFn;

// What a touch message looks like in this Xcode, found once at start.
static size_t headerSize = 0x20;  // mach header (0x18), the payload's size (4), the event type (1), padding
static size_t payloadSize;        // the size the message says each payload has
static size_t xOffset, yOffset;   // where the fractions are, from the start of a payload
static BOOL complete;             // the message already holds both payloads

static void reply(NSString *line) {
  printf("%s\n", line.UTF8String);
  fflush(stdout);
}

static NSString *sendMessage(void *message) {
  if (!message) return @"SimulatorKit made no message";
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  __block NSError *failed = nil;
  SEL sel = NSSelectorFromString(@"sendWithMessage:freeWhenDone:completionQueue:completion:");
  void (*call)(id, SEL, void *, BOOL, dispatch_queue_t, void (^)(NSError *)) = (void *)[client methodForSelector:sel];
  call(client, sel, message, YES, dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^(NSError *e) {
    failed = e;
    dispatch_semaphore_signal(done);
  });
  if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) != 0) return @"the simulator didn't answer";
  return failed ? failed.localizedDescription : nil;
}

/// The offset of a double with this value in the first `length` bytes, or NSNotFound.
static size_t find(const unsigned char *bytes, size_t length, double value, size_t from) {
  for (size_t at = from; at + sizeof(double) <= length; at += 4) {
    double v;
    memcpy(&v, bytes + at, sizeof v);
    if (v == value) return at;
  }
  return NSNotFound;
}

/// Learns where this Xcode's touch message keeps the fractions. Nil when it's understood.
static NSString *learnTouches(void) {
  double x = 0.1234567, y = 0.7654321;
  CGPoint point = CGPointMake(x, y);
  unsigned char *m = mouseFn(&point, NULL, 0x32, NSEventTypeLeftMouseDown, CGSizeMake(1, 1), 0);
  if (!m) return @"SimulatorKit made no touch message";
  size_t length = malloc_size(m);
  unsigned int inner;
  memcpy(&inner, m + 0x18, sizeof inner);
  size_t fx = find(m, length, x, headerSize), fy = find(m, length, y, headerSize);
  if (inner == 0 || inner > 0x400 || fx == NSNotFound || fy == NSNotFound || fx < headerSize || fy < headerSize || fx - headerSize >= inner) {
    free(m);
    return @"this Xcode's touch messages aren't the kind Piopio knows";
  }
  payloadSize = inner;
  xOffset = fx - headerSize;
  yOffset = fy - headerSize;
  // Both payloads are there when the fractions also sit in the second one.
  complete = headerSize + 2 * payloadSize <= length && find(m, headerSize + 2 * payloadSize, x, headerSize + payloadSize) != NSNotFound;
  free(m);
  return nil;
}

static void *touch(double x, double y, BOOL down) {
  CGPoint point = CGPointMake(x, y);
  unsigned char *made = mouseFn(&point, NULL, 0x32, down ? NSEventTypeLeftMouseDown : NSEventTypeLeftMouseUp, CGSizeMake(1, 1), 0);
  if (!made) return NULL;
  memcpy(made + headerSize + xOffset, &x, sizeof x);
  memcpy(made + headerSize + yOffset, &y, sizeof y);
  if (complete) return made;
  // idb's way for Xcodes whose function makes one payload: the same payload twice, the second marked as such.
  size_t size = headerSize + 2 * payloadSize;
  unsigned char *message = calloc(1, size);
  memcpy(message, made, headerSize + payloadSize);
  unsigned long long now = mach_absolute_time();
  memcpy(message + headerSize + 4, &now, sizeof now);
  memcpy(message + headerSize + payloadSize, message + headerSize, payloadSize);
  unsigned int one = 1, two = 2;
  memcpy(message + headerSize + payloadSize + 0x10, &one, sizeof one);
  memcpy(message + headerSize + payloadSize + 0x14, &two, sizeof two);
  free(made);
  return message;
}

static NSString *key(unsigned int usage, unsigned int modifier) {
  NSString *failed = nil;
  if (modifier) failed = sendMessage(keyFn(modifier, 1));
  if (!failed) failed = sendMessage(keyFn(usage, 1));
  usleep(30000);
  if (!failed) failed = sendMessage(keyFn(usage, 2));
  if (modifier) {
    NSString *up = sendMessage(keyFn(modifier, 2));
    failed = failed ?: up;
  }
  return failed;
}

static double clamp(double v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

static NSString *run(NSArray<NSString *> *words) {
  NSString *name = words.firstObject;
  if ([name isEqualToString:@"tap"] && words.count == 3) {
    double x = clamp(words[1].doubleValue), y = clamp(words[2].doubleValue);
    NSString *failed = sendMessage(touch(x, y, YES));
    usleep(40000);
    return failed ?: sendMessage(touch(x, y, NO));
  }
  if ([name isEqualToString:@"swipe"] && words.count == 6) {
    double x1 = clamp(words[1].doubleValue), y1 = clamp(words[2].doubleValue), x2 = clamp(words[3].doubleValue), y2 = clamp(words[4].doubleValue);
    int steps = MAX(4, MIN(60, words[5].intValue / 16));
    useconds_t every = (useconds_t)MAX(8, words[5].intValue / steps) * 1000;
    NSString *failed = sendMessage(touch(x1, y1, YES));
    for (int i = 1; i <= steps && !failed; i++) {
      usleep(every);
      failed = sendMessage(touch(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps, YES));
    }
    NSString *up = sendMessage(touch(x2, y2, NO));
    return failed ?: up;
  }
  if ([name isEqualToString:@"key"] && (words.count == 2 || words.count == 3)) {
    unsigned int modifier = 0;
    if (words.count == 3) modifier = [words[2] isEqualToString:@"shift"] ? 0xE1 : [words[2] isEqualToString:@"command"] ? 0xE3 : 0;
    return key((unsigned int)words[1].intValue, modifier);
  }
  if ([name isEqualToString:@"button"] && words.count == 2) {
    NSDictionary<NSString *, NSNumber *> *sources = @{@"home": @0x0, @"lock": @0x1, @"side": @0xbb8, @"siri": @0x400002};
    NSNumber *source = sources[words[1]];
    if (!source) return [NSString stringWithFormat:@"no button called %@", words[1]];
    NSString *failed = sendMessage(buttonFn(source.unsignedIntValue, 1, 0x33));
    usleep(60000);
    return failed ?: sendMessage(buttonFn(source.unsignedIntValue, 2, 0x33));
  }
  return [NSString stringWithFormat:@"unknown command: %@", [words componentsJoinedByString:@" "]];
}

static void *openFramework(NSArray<NSString *> *paths) {
  for (NSString *path in paths) {
    void *handle = dlopen(path.fileSystemRepresentation, RTLD_NOW);
    if (handle) return handle;
  }
  return NULL;
}

int main(int argc, const char **argv) {
  @autoreleasepool {
    if (argc < 2) {
      reply(@"error usage: piopio-sim <device> [<developer dir>]");
      return 2;
    }
    NSString *developer = argc > 2 ? @(argv[2]) : @"/Applications/Xcode.app/Contents/Developer";
    NSString *contents = developer.stringByDeletingLastPathComponent;
    if (!openFramework(@[@"/Library/Developer/PrivateFrameworks/CoreSimulator.framework/CoreSimulator",
                         [developer stringByAppendingPathComponent:@"Library/PrivateFrameworks/CoreSimulator.framework/CoreSimulator"]])) {
      reply(@"error CoreSimulator isn't on this Mac: install Xcode and its simulators");
      return 1;
    }
    void *kit = openFramework(@[[contents stringByAppendingPathComponent:@"SharedFrameworks/SimulatorKit.framework/SimulatorKit"],
                                [developer stringByAppendingPathComponent:@"Library/PrivateFrameworks/SimulatorKit.framework/SimulatorKit"]]);
    if (!kit) {
      reply([NSString stringWithFormat:@"error no SimulatorKit in %@", contents]);
      return 1;
    }
    mouseFn = (MouseFn)dlsym(kit, "IndigoHIDMessageForMouseNSEvent");
    keyFn = (KeyFn)dlsym(kit, "IndigoHIDMessageForKeyboardArbitrary");
    buttonFn = (ButtonFn)dlsym(kit, "IndigoHIDMessageForButton");
    Class hidClass = NSClassFromString(@"SimulatorKit.SimDeviceLegacyHIDClient") ?: NSClassFromString(@"SimDeviceLegacyHIDClient");
    Class contextClass = NSClassFromString(@"SimServiceContext");
    if (!mouseFn || !keyFn || !buttonFn || !hidClass || !contextClass) {
      reply(@"error this Xcode's SimulatorKit lacks what Piopio uses to touch the screen");
      return 1;
    }
    NSString *why = learnTouches();
    if (why) {
      reply([@"error " stringByAppendingString:why]);
      return 1;
    }

    NSError *error = nil;
    SEL sharedSel = NSSelectorFromString(@"sharedServiceContextForDeveloperDir:error:");
    id context = ((id (*)(id, SEL, NSString *, NSError **))[contextClass methodForSelector:sharedSel])(contextClass, sharedSel, developer, &error);
    SEL setSel = NSSelectorFromString(@"defaultDeviceSetWithError:");
    id set = context ? ((id (*)(id, SEL, NSError **))[context methodForSelector:setSel])(context, setSel, &error) : nil;
    if (!set) {
      reply([NSString stringWithFormat:@"error no simulators: %@", error.localizedDescription ?: @"CoreSimulator didn't answer"]);
      return 1;
    }
    NSString *wanted = @(argv[1]);
    id device = nil;
    for (id d in [set valueForKey:@"devices"]) {
      if ([[[d valueForKey:@"UDID"] UUIDString] caseInsensitiveCompare:wanted] == NSOrderedSame || [[d valueForKey:@"name"] isEqualToString:wanted]) device = d;
    }
    if (!device) {
      reply([NSString stringWithFormat:@"error no simulator called %@", wanted]);
      return 1;
    }
    SEL initSel = NSSelectorFromString(@"initWithDevice:error:");
    client = ((id (*)(id, SEL, id, NSError **))[[hidClass alloc] methodForSelector:initSel])([hidClass alloc], initSel, device, &error);
    if (!client) {
      reply([NSString stringWithFormat:@"error can't reach the simulator's touch screen: %@", error.localizedDescription ?: @"is it running?"]);
      return 1;
    }

    // The screen's size, from the descriptor that has one (an iPhone lists four screens, one with a size).
    CGSize size = CGSizeZero;
    for (id port in [[device valueForKey:@"io"] valueForKey:@"ioPorts"]) {
      SEL descriptorSel = NSSelectorFromString(@"descriptor");
      if (![port respondsToSelector:descriptorSel]) continue;
      id descriptor = ((id (*)(id, SEL))objc_msgSend)(port, descriptorSel);
      SEL sizeSel = NSSelectorFromString(@"displaySize");
      if (![descriptor respondsToSelector:sizeSel]) continue;
      CGSize s = ((CGSize (*)(id, SEL))objc_msgSend)(descriptor, sizeSel);
      if (s.width * s.height > size.width * size.height) size = s;
    }
    reply([NSString stringWithFormat:@"ready %.0f %.0f %@", size.width, size.height, complete ? @"complete" : @"assembled"]);

    char *line = NULL;
    size_t capacity = 0;
    while (getline(&line, &capacity, stdin) > 0) {
      @autoreleasepool {
        NSString *text = [@(line) stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        if (!text.length) continue;
        NSArray<NSString *> *words = [text componentsSeparatedByCharactersInSet:NSCharacterSet.whitespaceCharacterSet];
        NSString *failed = run(words);
        reply(failed ? [@"error " stringByAppendingString:failed] : @"ok");
      }
    }
    free(line);
  }
  return 0;
}
