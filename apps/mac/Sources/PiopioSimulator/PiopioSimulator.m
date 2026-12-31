// See PiopioSimulator.h. What was learned on Xcode 27.3 is in docs/research/simulator-s1-2026-12-31.md and spec 68 §4.2.
#import "PiopioSimulator.h"
#import <AppKit/AppKit.h>
#include <dlfcn.h>
#include <mach/mach_time.h>
#include <malloc/malloc.h>
#include <objc/message.h>

typedef void *(*MouseFn)(CGPoint *, CGPoint *, unsigned int, NSEventType, CGSize, unsigned int);
typedef void *(*KeyFn)(unsigned int, unsigned int);
typedef void *(*ButtonFn)(unsigned int, unsigned int, unsigned int);

static MouseFn mouseFn;
static KeyFn keyFn;
static ButtonFn buttonFn;
static Class hidClass;

// What a touch message looks like in this Xcode, found once.
static const size_t headerSize = 0x20;  // mach header (0x18), the payload's size (4), the event type (1), padding
static size_t payloadSize;              // the size the message says each payload has
static size_t xOffset, yOffset;         // where the fractions are, from the start of a payload
static BOOL complete;                   // the message already holds both payloads

static id call0(id target, NSString *selector) {
    SEL sel = NSSelectorFromString(selector);
    return [target respondsToSelector:sel] ? ((id (*)(id, SEL))objc_msgSend)(target, sel) : nil;
}

static id value(id object, NSString *key) {
    @try {
        return [object valueForKey:key];
    } @catch (NSException *e) {
        return nil;
    }
}

static void *openFramework(NSArray<NSString *> *paths) {
    for (NSString *path in paths) {
        void *handle = dlopen(path.fileSystemRepresentation, RTLD_NOW);
        if (handle) return handle;
    }
    return NULL;
}

/// The offset of a double with this value from `from` on, or NSNotFound.
static size_t findDouble(const unsigned char *bytes, size_t length, double wanted, size_t from) {
    for (size_t at = from; at + sizeof(double) <= length; at += 4) {
        double v;
        memcpy(&v, bytes + at, sizeof v);
        if (v == wanted) return at;
    }
    return NSNotFound;
}

/// Where this Xcode's touch message keeps the fractions. Nil when it's understood.
static NSString *learnTouches(void) {
    double x = 0.1234567, y = 0.7654321;
    CGPoint point = CGPointMake(x, y);
    unsigned char *m = mouseFn(&point, NULL, 0x32, NSEventTypeLeftMouseDown, CGSizeMake(1, 1), 0);
    if (!m) return @"SimulatorKit made no touch message";
    size_t length = malloc_size(m);
    unsigned int inner;
    memcpy(&inner, m + 0x18, sizeof inner);
    size_t fx = findDouble(m, length, x, headerSize), fy = findDouble(m, length, y, headerSize);
    if (inner == 0 || inner > 0x400 || fx == NSNotFound || fy == NSNotFound || fx - headerSize >= inner || fy - headerSize >= inner) {
        free(m);
        return @"this Xcode's touch messages aren't the kind Piopio knows";
    }
    payloadSize = inner;
    xOffset = fx - headerSize;
    yOffset = fy - headerSize;
    complete = headerSize + 2 * payloadSize <= length && findDouble(m, headerSize + 2 * payloadSize, x, headerSize + payloadSize) != NSNotFound;
    free(m);
    return nil;
}

static void *touchMessage(double x, double y, PSTouchPhase phase) {
    CGPoint point = CGPointMake(x, y);
    NSEventType type = phase == PSTouchPhaseUp ? NSEventTypeLeftMouseUp : phase == PSTouchPhaseMove ? NSEventTypeLeftMouseDragged : NSEventTypeLeftMouseDown;
    unsigned char *made = mouseFn(&point, NULL, 0x32, type, CGSizeMake(1, 1), 0);
    if (!made) return NULL;
    memcpy(made + headerSize + xOffset, &x, sizeof x);
    memcpy(made + headerSize + yOffset, &y, sizeof y);
    if (complete) return made;
    // idb's way for Xcodes whose function makes one payload: the same payload twice, the second marked as such.
    unsigned char *message = calloc(1, headerSize + 2 * payloadSize);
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

static double clamp(double v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

@interface PSDevice ()
@property (nonatomic, readwrite, copy) NSString *udid, *name, *runtime, *platform;
@property (nonatomic, readwrite) BOOL booted;
@property (nonatomic, strong) id simDevice;
@end

@implementation PSDevice
@end

@interface PSScreen ()
@property (nonatomic, readwrite) PSDevice *device;
@property (nonatomic, readwrite) CGSize size;
@property (nonatomic, strong) id client;
@property (nonatomic, strong, nullable) id screen;
@property (nonatomic, strong, nullable) NSUUID *watching;
@property (nonatomic) BOOL oldCallbacks;
@end

@implementation PSScreen

- (BOOL)completeTouches { return complete; }

- (nullable NSString *)send:(void *)message {
    if (!message) return @"SimulatorKit made no message";
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    __block NSError *failed = nil;
    SEL sel = NSSelectorFromString(@"sendWithMessage:freeWhenDone:completionQueue:completion:");
    void (*send)(id, SEL, void *, BOOL, dispatch_queue_t, void (^)(NSError *)) = (void *)[self.client methodForSelector:sel];
    send(self.client, sel, message, YES, dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^(NSError *e) {
        failed = e;
        dispatch_semaphore_signal(done);
    });
    if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 5 * NSEC_PER_SEC)) != 0) return @"the simulator didn't answer";
    return failed ? failed.localizedDescription : nil;
}

- (nullable NSString *)touch:(PSTouchPhase)phase x:(double)x y:(double)y {
    return [self send:touchMessage(clamp(x), clamp(y), phase)];
}

- (nullable NSString *)tapX:(double)x y:(double)y {
    NSString *failed = [self touch:PSTouchPhaseDown x:x y:y];
    usleep(40000);
    return failed ?: [self touch:PSTouchPhaseUp x:x y:y];
}

- (nullable NSString *)swipeFromX:(double)x1 y:(double)y1 toX:(double)x2 y:(double)y2 milliseconds:(int)ms {
    int steps = MAX(4, MIN(60, ms / 16));
    useconds_t every = (useconds_t)MAX(8, ms / steps) * 1000;
    NSString *failed = [self touch:PSTouchPhaseDown x:x1 y:y1];
    for (int i = 1; i <= steps && !failed; i++) {
        usleep(every);
        failed = [self touch:PSTouchPhaseMove x:x1 + (x2 - x1) * i / steps y:y1 + (y2 - y1) * i / steps];
    }
    NSString *up = [self touch:PSTouchPhaseUp x:x2 y:y2];
    return failed ?: up;
}

- (nullable NSString *)key:(unsigned int)usage down:(BOOL)down {
    return [self send:keyFn(usage, down ? 1 : 2)];
}

- (nullable NSString *)pressKey:(unsigned int)usage modifier:(unsigned int)modifier {
    NSString *failed = modifier ? [self key:modifier down:YES] : nil;
    if (!failed) failed = [self key:usage down:YES];
    usleep(30000);
    if (!failed) failed = [self key:usage down:NO];
    if (modifier) {
        NSString *up = [self key:modifier down:NO];
        failed = failed ?: up;
    }
    return failed;
}

- (nullable NSString *)button:(NSString *)name {
    NSDictionary<NSString *, NSNumber *> *sources = @{@"home": @0x0, @"lock": @0x1, @"side": @0xbb8, @"siri": @0x400002};
    NSNumber *source = sources[name];
    if (!source) return [NSString stringWithFormat:@"no button called %@", name];
    NSString *failed = [self send:buttonFn(source.unsignedIntValue, 1, 0x33)];
    usleep(60000);
    return failed ?: [self send:buttonFn(source.unsignedIntValue, 2, 0x33)];
}

- (nullable IOSurface *)surface {
    return self.screen ? call0(self.screen, @"framebufferSurface") : nil;
}

- (BOOL)watchFramesOn:(dispatch_queue_t)queue onFrame:(void (^)(void))onFrame {
    [self stopWatching];
    if (!self.screen) return NO;
    NSUUID *uuid = [NSUUID UUID];
    // Xcode 27: one call for frames, new surfaces and new properties.
    SEL screens = NSSelectorFromString(@"registerScreenCallbacksWithUUID:callbackQueue:frameCallback:surfacesChangedCallback:propertiesChangedCallback:");
    if ([self.screen respondsToSelector:screens]) {
        ((void (*)(id, SEL, NSUUID *, dispatch_queue_t, id, id, id))objc_msgSend)(self.screen, screens, uuid, queue, ^{ onFrame(); }, ^(id s) { onFrame(); }, ^(id p) { onFrame(); });
        self.watching = uuid;
        self.oldCallbacks = NO;
        return YES;
    }
    // Older Xcodes: changed rectangles and new surfaces, each on its own.
    SEL damage = NSSelectorFromString(@"registerCallbackWithUUID:damageRectanglesCallback:");
    SEL surfaces = NSSelectorFromString(@"registerCallbackWithUUID:ioSurfacesChangeCallback:");
    if ([self.screen respondsToSelector:damage]) {
        ((void (*)(id, SEL, NSUUID *, id))objc_msgSend)(self.screen, damage, uuid, ^(id rects) { dispatch_async(queue, onFrame); });
        if ([self.screen respondsToSelector:surfaces]) ((void (*)(id, SEL, NSUUID *, id))objc_msgSend)(self.screen, surfaces, uuid, ^(id s) { dispatch_async(queue, onFrame); });
        self.watching = uuid;
        self.oldCallbacks = YES;
        return YES;
    }
    return NO;
}

- (void)stopWatching {
    NSUUID *uuid = self.watching;
    if (!uuid || !self.screen) return;
    self.watching = nil;
    if (!self.oldCallbacks) {
        ((void (*)(id, SEL, NSUUID *))objc_msgSend)(self.screen, NSSelectorFromString(@"unregisterScreenCallbacksWithUUID:"), uuid);
        return;
    }
    for (NSString *selector in @[@"unregisterDamageRectanglesCallbackWithUUID:", @"unregisterIOSurfacesChangeCallbackWithUUID:"]) {
        SEL sel = NSSelectorFromString(selector);
        if ([self.screen respondsToSelector:sel]) ((void (*)(id, SEL, NSUUID *))objc_msgSend)(self.screen, sel, uuid);
    }
}

- (void)dealloc {
    [self stopWatching];
}

@end

@interface PSSimulator ()
@property (nonatomic, strong) id set;
@property (nonatomic, copy) NSString *developerDir;
@end

@implementation PSSimulator

+ (nullable instancetype)simulatorWithDeveloperDir:(NSString *)developerDir error:(NSString *_Nullable *_Nullable)why {
    static NSString *loadFailure;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSString *contents = developerDir.stringByDeletingLastPathComponent;
        if (!openFramework(@[@"/Library/Developer/PrivateFrameworks/CoreSimulator.framework/CoreSimulator",
                             [developerDir stringByAppendingPathComponent:@"Library/PrivateFrameworks/CoreSimulator.framework/CoreSimulator"]])) {
            loadFailure = @"CoreSimulator isn't on this Mac: install Xcode and its simulators";
            return;
        }
        void *kit = openFramework(@[[contents stringByAppendingPathComponent:@"SharedFrameworks/SimulatorKit.framework/SimulatorKit"],
                                    [developerDir stringByAppendingPathComponent:@"Library/PrivateFrameworks/SimulatorKit.framework/SimulatorKit"]]);
        if (!kit) {
            loadFailure = [NSString stringWithFormat:@"no SimulatorKit in %@", contents];
            return;
        }
        mouseFn = (MouseFn)dlsym(kit, "IndigoHIDMessageForMouseNSEvent");
        keyFn = (KeyFn)dlsym(kit, "IndigoHIDMessageForKeyboardArbitrary");
        buttonFn = (ButtonFn)dlsym(kit, "IndigoHIDMessageForButton");
        hidClass = NSClassFromString(@"SimulatorKit.SimDeviceLegacyHIDClient") ?: NSClassFromString(@"SimDeviceLegacyHIDClient");
        if (!mouseFn || !keyFn || !buttonFn || !hidClass || !NSClassFromString(@"SimServiceContext")) {
            loadFailure = @"this Xcode's SimulatorKit lacks what Piopio uses to touch the screen";
            return;
        }
        loadFailure = learnTouches();
    });
    if (loadFailure) {
        if (why) *why = loadFailure;
        return nil;
    }
    NSError *error = nil;
    Class contextClass = NSClassFromString(@"SimServiceContext");
    SEL sharedSel = NSSelectorFromString(@"sharedServiceContextForDeveloperDir:error:");
    id context = ((id (*)(id, SEL, NSString *, NSError **))[contextClass methodForSelector:sharedSel])(contextClass, sharedSel, developerDir, &error);
    SEL setSel = NSSelectorFromString(@"defaultDeviceSetWithError:");
    id set = context ? ((id (*)(id, SEL, NSError **))[context methodForSelector:setSel])(context, setSel, &error) : nil;
    if (!set) {
        if (why) *why = [NSString stringWithFormat:@"no simulators: %@", error.localizedDescription ?: @"CoreSimulator didn't answer"];
        return nil;
    }
    PSSimulator *simulator = [PSSimulator new];
    simulator.set = set;
    simulator.developerDir = developerDir;
    return simulator;
}

- (NSArray<PSDevice *> *)devices {
    NSMutableArray<PSDevice *> *list = [NSMutableArray array];
    for (id d in value(self.set, @"devices") ?: @[]) {
        id runtime = value(d, @"runtime");
        NSNumber *available = value(runtime, @"available");
        if (!runtime || (available && !available.boolValue)) continue;
        PSDevice *device = [PSDevice new];
        device.simDevice = d;
        device.udid = [value(d, @"UDID") UUIDString] ?: @"";
        device.name = value(d, @"name") ?: @"";
        device.runtime = value(runtime, @"name") ?: @"";
        device.platform = [device.runtime componentsSeparatedByString:@" "].firstObject ?: @"";
        NSString *state = value(d, @"stateString");
        NSNumber *raw = value(d, @"state");
        device.booted = state ? [state isEqualToString:@"Booted"] : raw.unsignedIntegerValue == 3;
        [list addObject:device];
    }
    return list;
}

- (nullable PSScreen *)screenFor:(NSString *)wanted error:(NSString *_Nullable *_Nullable)why {
    PSDevice *device = nil;
    for (PSDevice *d in [self devices]) {
        if ([d.udid caseInsensitiveCompare:wanted] == NSOrderedSame || [d.name isEqualToString:wanted]) device = d;
    }
    if (!device) {
        if (why) *why = [NSString stringWithFormat:@"no simulator called %@", wanted];
        return nil;
    }
    NSError *error = nil;
    SEL initSel = NSSelectorFromString(@"initWithDevice:error:");
    id allocated = [hidClass alloc];
    id client = ((id (*)(id, SEL, id, NSError **))[allocated methodForSelector:initSel])(allocated, initSel, device.simDevice, &error);
    if (!client) {
        if (why) *why = [NSString stringWithFormat:@"can't reach the simulator's touch screen: %@", error.localizedDescription ?: @"is it running?"];
        return nil;
    }
    PSScreen *screen = [PSScreen new];
    screen.device = device;
    screen.client = client;
    // The screen that has a size (an iPhone lists four, one with a size), and its surface.
    CGSize size = CGSizeZero;
    for (id port in value(value(device.simDevice, @"io"), @"ioPorts") ?: @[]) {
        id descriptor = call0(port, @"descriptor");
        SEL sizeSel = NSSelectorFromString(@"displaySize");
        if (![descriptor respondsToSelector:sizeSel]) continue;
        CGSize s = ((CGSize (*)(id, SEL))objc_msgSend)(descriptor, sizeSel);
        if (s.width * s.height > size.width * size.height) {
            size = s;
            if ([descriptor respondsToSelector:NSSelectorFromString(@"framebufferSurface")]) screen.screen = descriptor;
        }
    }
    screen.size = size;
    return screen;
}

@end
