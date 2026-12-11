import Foundation
import PiopioKit

// piopio-secrets: the engine reads its secrets through this when no app is connected (a background engine with the app
// closed). The answers are in PiopioKit's SecretsHelper; the reading is PiopioKit's Keychain, the app's own code.
//
// A tiny app bundle (Contents/Helpers/piopio-secrets.app), not a bare tool: the keychain access group is a restricted
// entitlement, which macOS honors only with a provisioning profile, and only a bundle can embed one. The engine runs
// its executable directly. It is signed with the app's access group (Keychain.entitlements), under its own bundle ID.

let (exit, value) = SecretsHelper.answer(Array(CommandLine.arguments.dropFirst()), usable: Keychain.usesDataProtection, confined: ProcessSandbox.isConfined, read: Keychain.readWithoutPrompt)
if let value { FileHandle.standardOutput.write(Data(value.utf8)) }
if exit == .usage { FileHandle.standardError.write(Data("usage: piopio-secrets status | get <name>\n".utf8)) }
Foundation.exit(exit.rawValue)
