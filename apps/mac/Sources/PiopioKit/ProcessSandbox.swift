#if os(macOS) // Only the Mac app has this; the phone (docs/spec/57) builds without it.
import Darwin

/// Whether this process runs inside a macOS sandbox: Piopio's Seatbelt profile for Build's commands
/// (packages/extensions/src/sandbox.ts), or any other. A sandbox is inherited by everything a process starts, so a
/// confined command can't start anything that runs outside it. Helpers that hand out what a confined command must
/// never get (`piopio-secrets`) refuse when this is true, wherever the binary was copied to.
public enum ProcessSandbox {
    public static let isConfined: Bool = {
        // libsystem_sandbox's `sandbox_check(pid, NULL, SANDBOX_FILTER_NONE)`: 1 when `pid` is sandboxed. Not in the
        // public headers; Chromium and WebKit call it the same way. Called with no operation, so no variadic arguments.
        typealias SandboxCheck = @convention(c) (pid_t, UnsafePointer<CChar>?, Int32) -> Int32
        // RTLD_DEFAULT.
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "sandbox_check") else { return true }
        return unsafeBitCast(symbol, to: SandboxCheck.self)(getpid(), nil, 0) != 0
    }()
}
#endif
