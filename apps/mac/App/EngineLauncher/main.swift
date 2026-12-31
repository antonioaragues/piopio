import Darwin
import Foundation

// piopio-engine: starts the engine bundled in Piopio.app (Contents/Helpers/node on Contents/Resources/engine/main.js).
// The app runs it as a child process; in background mode launchd runs it from the LaunchAgent, which can only name
// programs by their path inside the bundle. Output goes to <PIOPIO_HOME>/logs/engine.log.

var size: UInt32 = 0
_ = _NSGetExecutablePath(nil, &size)
var buffer = [CChar](repeating: 0, count: Int(size))
_ = _NSGetExecutablePath(&buffer, &size)
let contents = URL(fileURLWithPath: String(cString: buffer)).resolvingSymlinksInPath()
    .deletingLastPathComponent().deletingLastPathComponent()
let node = contents.appending(path: "Helpers/node").path
let main = contents.appending(path: "Resources/engine/main.js").path

// Nothing from whoever started this changes what the engine runs: no NODE_OPTIONS (`--require` a script into the
// engine), and the helpers are always this bundle's (security audit 2026-12-11, H-1). The app passes the engine only
// what it means to. Debug and local test builds (PIOPIO_AUTOMATION, scripts/build-app.sh) keep theirs.
for key in ProcessInfo.processInfo.environment.keys where key.hasPrefix("NODE_") { unsetenv(key) }
#if !(DEBUG || PIOPIO_AUTOMATION)
unsetenv("PIOPIO_FM")
unsetenv("PIOPIO_SIM")
unsetenv("PIOPIO_SECRETS_HELPER")
#endif
let env = ProcessInfo.processInfo.environment
let home = env["PIOPIO_HOME"] ?? FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Application Support/Piopio").path
try? FileManager.default.createDirectory(atPath: "\(home)/logs", withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
setenv("PIOPIO_HOME", home, 1)
// Node keeps the code it compiled for main.js here, so later starts skip most of that work. Node trusts what it finds
// in it and it sits outside the signed bundle: only yours (0700), and in Caches, so it's never in a backup or restored
// from one. Node checks each entry against the file's contents and its own version, so an update just compiles again.
// The engine keeps it for itself (main.ts takes it out of what it passes on).
let compileCache = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Caches/app.piopio/compile-cache").path
if (try? FileManager.default.createDirectory(atPath: compileCache, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])) != nil,
   chmod(compileCache, 0o700) == 0 {
    setenv("NODE_COMPILE_CACHE", compileCache, 1)
}
// Apple's on-device model for utility work (07-shared §1.3): the helper next to this launcher.
let fm = contents.appending(path: "MacOS/piopio-fm").path
if env["PIOPIO_FM"] == nil, FileManager.default.isExecutableFile(atPath: fm) { setenv("PIOPIO_FM", fm, 1) }
// Touching the iOS simulator (docs/spec/68 S3): the helper next to this launcher.
let sim = contents.appending(path: "MacOS/piopio-sim").path
if env["PIOPIO_SIM"] == nil, FileManager.default.isExecutableFile(atPath: sim) { setenv("PIOPIO_SIM", sim, 1) }
// Secrets with no app connected (02-architecture §7): the helper app inside this bundle.
let secrets = contents.appending(path: "Helpers/piopio-secrets.app/Contents/MacOS/piopio-secrets").path
if env["PIOPIO_SECRETS_HELPER"] == nil, FileManager.default.isExecutableFile(atPath: secrets) { setenv("PIOPIO_SECRETS_HELPER", secrets, 1) }
let log = open("\(home)/logs/engine.log", O_WRONLY | O_CREAT | O_APPEND, 0o600)
if log >= 0 {
    dup2(log, STDOUT_FILENO)
    dup2(log, STDERR_FILENO)
    close(log)
}

let args = [node, main] + CommandLine.arguments.dropFirst()
var argv = args.map { strdup($0) } + [nil]
execv(node, &argv)
FileHandle.standardError.write(Data("piopio-engine: cannot run \(node): \(String(cString: strerror(errno)))\n".utf8))
exit(1)
