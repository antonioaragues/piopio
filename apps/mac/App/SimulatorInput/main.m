// piopio-sim: touches, keys and buttons for one simulator (docs/spec/68 S3), through PiopioSimulator (Xcode's own
// SimulatorKit, with no window and no permission; apps/mac/Sources/PiopioSimulator). The engine starts one per device
// and keeps it running:
//
//   piopio-sim <device UDID or name> [<developer dir>]
//
// It answers one line when it's ready, then one line per command it reads on stdin:
//
//   ready <width> <height> <mode>       the screen in pixels; mode is "complete" or "assembled" (PiopioSimulator.h)
//   tap <x> <y>                         a point as fractions of the screen (0…1, from the top left)
//   swipe <x1> <y1> <x2> <y2> <ms>      a drag from one point to another, in about that many milliseconds
//   key <usage> [shift|command]         a keyboard key by its HID usage (a = 4, return = 40)
//   button <home|lock|side|siri>        a hardware button
//   rotate <1|2|3|4>                    turn the device: portrait, upside down, landscape left, landscape right
//   describe <x> <y>                    the words on the screen at that point (what a tap there would hit)
// Points are fractions of the screen as it's seen, turned with the device.
//   → ok | text <words> | none | error <why>
@import Foundation;
@import PiopioSimulator;
#include <stdio.h>

static void reply(NSString *line) {
    printf("%s\n", line.UTF8String);
    fflush(stdout);
}

static NSString *run(PSScreen *screen, NSArray<NSString *> *words) {
    NSString *name = words.firstObject;
    if ([name isEqualToString:@"tap"] && words.count == 3) return [screen tapX:words[1].doubleValue y:words[2].doubleValue];
    if ([name isEqualToString:@"swipe"] && words.count == 6) {
        return [screen swipeFromX:words[1].doubleValue y:words[2].doubleValue toX:words[3].doubleValue y:words[4].doubleValue milliseconds:words[5].intValue];
    }
    if ([name isEqualToString:@"key"] && (words.count == 2 || words.count == 3)) {
        unsigned int modifier = words.count == 3 ? ([words[2] isEqualToString:@"shift"] ? 0xE1 : [words[2] isEqualToString:@"command"] ? 0xE3 : 0) : 0;
        return [screen pressKey:(unsigned int)words[1].intValue modifier:modifier];
    }
    if ([name isEqualToString:@"button"] && words.count == 2) return [screen button:words[1]];
    if ([name isEqualToString:@"rotate"] && words.count == 2) return [screen rotate:words[1].intValue];
    return [NSString stringWithFormat:@"unknown command: %@", [words componentsJoinedByString:@" "]];
}

int main(int argc, const char **argv) {
    @autoreleasepool {
        if (argc < 2) {
            reply(@"error usage: piopio-sim <device> [<developer dir>]");
            return 2;
        }
        NSString *developer = argc > 2 ? @(argv[2]) : @"/Applications/Xcode.app/Contents/Developer";
        NSString *why = nil;
        PSSimulator *simulator = [PSSimulator simulatorWithDeveloperDir:developer error:&why];
        PSScreen *screen = simulator ? [simulator screenFor:@(argv[1]) error:&why] : nil;
        if (!screen) {
            reply([@"error " stringByAppendingString:why ?: @"the simulator can't be reached"]);
            return 1;
        }
        reply([NSString stringWithFormat:@"ready %.0f %.0f %@", screen.size.width, screen.size.height, screen.completeTouches ? @"complete" : @"assembled"]);

        char *line = NULL;
        size_t capacity = 0;
        while (getline(&line, &capacity, stdin) > 0) {
            @autoreleasepool {
                NSString *text = [@(line) stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
                if (!text.length) continue;
                NSArray<NSString *> *words = [text componentsSeparatedByCharactersInSet:NSCharacterSet.whitespaceCharacterSet];
                // describe answers with words, not ok: what a tap at that point would hit, on one line.
                if ([words.firstObject isEqualToString:@"describe"] && words.count == 3) {
                    NSString *said = [screen textAtX:words[1].doubleValue y:words[2].doubleValue];
                    NSString *flat = [[said componentsSeparatedByCharactersInSet:NSCharacterSet.newlineCharacterSet] componentsJoinedByString:@" "];
                    reply(flat.length ? [@"text " stringByAppendingString:flat] : @"none");
                    continue;
                }
                NSString *failed = run(screen, words);
                reply(failed ? [@"error " stringByAppendingString:failed] : @"ok");
            }
        }
        free(line);
    }
    return 0;
}
