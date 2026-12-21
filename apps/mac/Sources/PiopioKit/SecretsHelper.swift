#if os(macOS) // Only the Mac app has this; the phone (docs/spec/57) builds without it.
import Foundation

/// What `piopio-secrets` (apps/mac/App/SecretsHelper) answers: the engine runs it to read a secret when no app is
/// connected (docs/spec/02-architecture §7). Read-only; packages/engine/src/secrets.ts reads these exit codes.
///
///   piopio-secrets status       → 0 when it can read the app's secrets, 2 when it can't
///   piopio-secrets get <name>   → 0 and the value on stdout (no newline), 1 when there's none, 2 when it can't read
///
/// Run from inside a sandbox (a Build command under Piopio's Seatbelt profile, or anything it started) it answers
/// nothing: 3, "refused". A confined command could otherwise print every secret Piopio keeps, the profile allowing
/// it to run programs; the check is on the process itself, so a copy of the helper elsewhere refuses too.
public enum SecretsHelper {
    public enum Exit: Int32, Sendable {
        case found = 0
        case missing = 1
        /// No keychain access group (an ad hoc build): reading would mean password prompts nobody can answer.
        case unavailable = 2
        /// Asked from inside a sandbox (`ProcessSandbox.isConfined`).
        case refused = 3
        case usage = 64
    }

    /// `arguments` without the program name. `usable` says whether the data protection keychain can be used; `confined`
    /// whether this process runs in a sandbox, where nothing is read.
    public static func answer(_ arguments: [String], usable: Bool, confined: Bool, read: (String) -> String?) -> (exit: Exit, value: String?) {
        if confined, ["status", "get"].contains(arguments.first ?? "") { return (.refused, nil) }
        switch (arguments.first, arguments.count) {
        case ("status", 1):
            return (usable ? .found : .unavailable, nil)
        case ("get", 2):
            guard usable else { return (.unavailable, nil) }
            guard let value = read(arguments[1]) else { return (.missing, nil) }
            return (.found, value)
        default:
            return (.usage, nil)
        }
    }
}
#endif
