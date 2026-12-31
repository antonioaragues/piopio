// The iOS simulator through Xcode's own SimulatorKit and CoreSimulator (docs/spec/68 S1, S3, S4): its devices, its
// screen live, and touches, keys and buttons, with no window and no permission. The app's Simulator panel and
// piopio-sim (the agent's) both use it.
//
// SimulatorKit is private and changes between Xcodes, so nothing about it is assumed: the developer folder is the one
// given, SimulatorKit is looked for where each Xcode keeps it, and where a touch's fractions go is found in the message
// Xcode itself makes. Anything it doesn't understand is an error with the reason, never a guess.
#import <Foundation/Foundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <IOSurface/IOSurfaceObjC.h>

NS_ASSUME_NONNULL_BEGIN

typedef NS_ENUM(NSInteger, PSTouchPhase) {
    PSTouchPhaseDown,
    PSTouchPhaseMove,
    PSTouchPhaseUp,
};

/// A simulator as CoreSimulator lists it.
@interface PSDevice : NSObject
@property (nonatomic, readonly, copy) NSString *udid;
@property (nonatomic, readonly, copy) NSString *name;
/// "iOS 27.3", "tvOS 27.3": the runtime's name.
@property (nonatomic, readonly, copy) NSString *runtime;
/// "iOS", "tvOS", "watchOS", "visionOS": the runtime name's first word.
@property (nonatomic, readonly, copy) NSString *platform;
@property (nonatomic, readonly) BOOL booted;
@end

/// One running device: its screen and its touch screen, keyboard and buttons.
@interface PSScreen : NSObject
@property (nonatomic, readonly) PSDevice *device;
/// The screen in pixels; zero when the device didn't say.
@property (nonatomic, readonly) CGSize size;
/// How touches are built: whole as this Xcode makes them (Xcode 27.3), or with idb's second payload added.
@property (nonatomic, readonly) BOOL completeTouches;

/// Which way the device is turned, as UIDeviceOrientation numbers it: 1 portrait, 2 upside down, 3 landscape left
/// (turned counterclockwise: its top on the left), 4 landscape right. Remembered per device and boot, for every
/// process that shows or touches it (Piopio's panel and piopio-sim); a device that booted since is upright again.
@property (nonatomic, readonly) int orientation;
/// The screen in pixels as it's seen, turned: `size` with its sides swapped in landscape.
@property (nonatomic, readonly) CGSize shownSize;
/// Turns the device (1…4, as `orientation`), as Simulator's Rotate does: through its PurpleWorkspacePort.
- (nullable NSString *)rotate:(int)orientation;

/// A finger down, moved or up at a point given as fractions of the screen as it's seen, turned (0…1 from the top
/// left). Nil when sent.
- (nullable NSString *)touch:(PSTouchPhase)phase x:(double)x y:(double)y;
- (nullable NSString *)tapX:(double)x y:(double)y;
- (nullable NSString *)swipeFromX:(double)x1 y:(double)y1 toX:(double)x2 y:(double)y2 milliseconds:(int)ms;
/// A keyboard key by HID usage (a = 4, return = 40), down or up.
- (nullable NSString *)key:(unsigned int)usage down:(BOOL)down;
/// A key pressed and let go, with a modifier's usage held (0: none; left shift 0xE1, left command 0xE3).
- (nullable NSString *)pressKey:(unsigned int)usage modifier:(unsigned int)modifier;
/// home, lock, side or siri.
- (nullable NSString *)button:(NSString *)name;

/// The words on the screen at a point given as fractions (the button or label a tap there would hit), read with
/// Vision's text recognition from the screen as it is: nil when there are none near it.
- (nullable NSString *)textAtX:(double)x y:(double)y;

/// Every run of words on the screen as it's seen, with its box as fractions from the top left: @{@"text", @"x", @"y",
/// @"width", @"height"}. Comments on the screen are pinned to these (docs/spec/71 C5).
- (NSArray<NSDictionary<NSString *, id> *> *)textBoxes;

/// The screen as it is now, or nil when this Xcode doesn't share it.
- (nullable IOSurface *)surface;
/// Calls `onFrame` on `queue` each time the screen changes, until `stopWatching`. NO when this Xcode offers no way.
- (BOOL)watchFramesOn:(dispatch_queue_t)queue onFrame:(void (^)(void))onFrame;
- (void)stopWatching;
@end

/// Xcode's simulators, loaded once per process.
@interface PSSimulator : NSObject
/// The developer folder's simulators (xcode-select's), or nil with why when that Xcode can't be used.
+ (nullable instancetype)simulatorWithDeveloperDir:(NSString *)developerDir error:(NSString *_Nullable *_Nullable)why;
/// The available devices, as CoreSimulator lists them now.
- (NSArray<PSDevice *> *)devices;
/// A running device's screen, by UDID or name, or nil with why.
- (nullable PSScreen *)screenFor:(NSString *)device error:(NSString *_Nullable *_Nullable)why;
@end

NS_ASSUME_NONNULL_END
