import AppKit
import Observation
import PiopioKit
import Sparkle
import SwiftUI

/// An update Sparkle found: its version and what it brings (the appcast's notes, which are its CHANGELOG.md section).
struct UpdateInfo: Equatable, Sendable {
    var version: String
    var notes: Changelog.Content
    var bytes: UInt64?

    init(version: String, notes: Changelog.Content, bytes: UInt64? = nil) {
        self.version = version
        self.notes = notes
        self.bytes = bytes
    }

    init(_ item: SUAppcastItem) {
        version = item.displayVersionString
        notes = Changelog.Content(notes: item.itemDescription ?? "")
        bytes = item.contentLength > 0 ? item.contentLength : nil
    }
}

/// Sparkle 2 updates (docs/design/updates). Off unless the build sets both SUFeedURL and SUPublicEDKey (release builds;
/// docs/releasing.md). Sparkle checks daily and downloads in the background; Piopio draws every surface itself: the
/// yolk Update chip and its preview, Restart to update (Sparkle's install-now block), and the status in About Piopio.
@Observable @MainActor
final class AppUpdater {
    static let shared = AppUpdater()

    enum Pending: Equatable {
        /// Downloaded; installs when Piopio quits, or now with Restart.
        case ready(UpdateInfo)
        /// Found but not downloaded (automatic installs are off): Sparkle's own window downloads and installs it.
        case available(UpdateInfo)

        var info: UpdateInfo {
            switch self { case .ready(let i), .available(let i): i }
        }
    }

    enum Check: Equatable {
        case idle, checking
        case failed(String)
    }

    /// The update waiting, if any: it shows the chip.
    private(set) var pending: Pending?
    private(set) var check: Check = .idle
    private(set) var lastCheck: Date?
    /// Restart was pressed while something runs here: what it waits for (titles). Empty while not waiting.
    private(set) var waitingFor: [String] = []
    private(set) var canCheck = false

    /// Set while Piopio quits to install an update: quitting doesn't ask about running sessions again.
    @ObservationIgnored private(set) var restarting = false
    @ObservationIgnored weak var engine: EngineController?
    @ObservationIgnored private let controller: SPUStandardUpdaterController?
    @ObservationIgnored private let delegate = UpdaterDelegate()
    @ObservationIgnored private let driverDelegate = DriverDelegate()
    @ObservationIgnored private var observation: NSKeyValueObservation?
    @ObservationIgnored private var installNow: InstallBlock?
    @ObservationIgnored private var waitTask: Task<Void, Never>?

    var isConfigured: Bool { controller != nil || demo }
    @ObservationIgnored private var demo = false

    var version: String {
        let info = Bundle.main.infoDictionary
        return "\(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))"
    }

    var shortVersion: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?" }

    var checksAutomatically: Bool {
        get { _ = canCheck; return controller?.updater.automaticallyChecksForUpdates ?? false }
        set { controller?.updater.automaticallyChecksForUpdates = newValue; canCheck = controller?.updater.canCheckForUpdates ?? false }
    }

    /// Downloads in the background and installs when Piopio quits (or at once, with Restart in the chip's preview). On
    /// from the first launch (SUAutomaticallyUpdate); only while it checks automatically.
    var installsAutomatically: Bool {
        get { _ = canCheck; return controller?.updater.automaticallyDownloadsUpdates ?? false }
        set { controller?.updater.automaticallyDownloadsUpdates = newValue; canCheck = controller?.updater.canCheckForUpdates ?? false }
    }

    private init() {
        let info = Bundle.main.infoDictionary
        let feed = info?["SUFeedURL"] as? String ?? ""
        let key = info?["SUPublicEDKey"] as? String ?? ""
        guard !feed.isEmpty, !key.isEmpty else {
            controller = nil
            startDemo()
            return
        }
        let controller = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: delegate, userDriverDelegate: driverDelegate)
        self.controller = controller
        lastCheck = controller.updater.lastUpdateCheckDate
        observation = controller.updater.observe(\.canCheckForUpdates, options: [.initial, .new]) { [weak self] updater, _ in
            let value = updater.canCheckForUpdates
            Task { @MainActor in self?.canCheck = value }
        }
    }

    /// "Check for Updates…" in the app menu: Sparkle's own window, which says when you're up to date.
    func checkForUpdates() {
        controller?.checkForUpdates(nil)
    }

    /// About Piopio's "Check now": quietly. An update it finds downloads and shows the chip like a daily check's.
    func checkInBackground() {
        guard let controller, controller.updater.canCheckForUpdates else { return }
        check = .checking
        controller.updater.checkForUpdatesInBackground()
    }

    /// Debug automation: download in the background and install on quit, with no UI.
    func installSilently() {
        controller?.updater.automaticallyDownloadsUpdates = true
        controller?.updater.checkForUpdatesInBackground()
    }

    // MARK: Restart

    /// Sessions, conversations and agent runs on this Mac that a restart would stop. None when the engine runs in the
    /// background: it keeps going while the app restarts.
    var busy: [String] {
        guard let engine, !engine.runsInBackground else { return [] }
        return (engine.buildSessions + engine.threads + engine.agents)
            .filter { [.running, .waitingApproval].contains(engine.liveStatus[$0.ref.id]) }
            .map(\.title)
    }

    /// Restart to update: installs now, or as soon as what runs here has finished.
    func restart() {
        switch pending {
        case .ready:
            let running = busy
            guard !running.isEmpty else { return install() }
            waitingFor = running
            waitTask?.cancel()
            waitTask = Task { [weak self] in
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(1))
                    guard let self, !self.waitingFor.isEmpty else { return }
                    let now = self.busy
                    if now.isEmpty { self.install(); return }
                    self.waitingFor = now
                }
            }
        case .available:
            // Not downloaded yet: Sparkle's window downloads it and offers Install and Relaunch.
            controller?.checkForUpdates(nil)
        case nil:
            break
        }
    }

    /// "Restart now anyway": what runs is stopped as quitting stops it.
    func restartAnyway() { install() }

    func cancelRestart() {
        waitTask?.cancel()
        waitingFor = []
    }

    private func install() {
        waitTask?.cancel()
        waitingFor = []
        guard let installNow else { return }
        restarting = true
        installNow.run()
    }

    // MARK: From Sparkle

    fileprivate func ready(_ info: UpdateInfo, install: InstallBlock) {
        installNow = install
        pending = .ready(info)
    }

    fileprivate func available(_ info: UpdateInfo) {
        if case .ready = pending { return }
        pending = .available(info)
    }

    /// Sparkle's own window closed (installed, skipped or dismissed): a found-but-not-downloaded update stops waiting.
    fileprivate func sessionFinished() {
        if case .available = pending { pending = nil }
    }

    fileprivate func finishedCycle(error: Error?) {
        lastCheck = controller?.updater.lastUpdateCheckDate ?? Date()
        if let error = error as NSError?, !(error.domain == SUSparkleErrorDomain && error.code == Int(SUError.noUpdateError.rawValue)) {
            check = .failed(error.localizedDescription)
        } else {
            check = .idle
        }
    }

    // MARK: Captures

    /// PIOPIO_DEMO_UPDATE=ready|available|waiting|checking|failed (Debug builds, which don't update themselves): an
    /// update as if Sparkle had found it, with the notes in PIOPIO_DEMO_UPDATE_NOTES (a CHANGELOG-style section's
    /// file) and the version in PIOPIO_DEMO_UPDATE_VERSION (0.2.0). Restart does nothing.
    private func startDemo() {
        #if DEBUG || PIOPIO_AUTOMATION
        let env = ProcessInfo.processInfo.environment
        guard let mode = env["PIOPIO_DEMO_UPDATE"] else { return }
        demo = true
        lastCheck = Date().addingTimeInterval(-3 * 3600)
        let notes = env["PIOPIO_DEMO_UPDATE_NOTES"].flatMap { try? String(contentsOfFile: $0, encoding: .utf8) } ?? ""
        let info = UpdateInfo(version: env["PIOPIO_DEMO_UPDATE_VERSION"] ?? "0.2.0", notes: Changelog.Content(notes: notes), bytes: 38_400_000)
        switch mode {
        case "available": pending = .available(info)
        case "checking": check = .checking
        case "failed": check = .failed("The Internet connection appears to be offline.")
        case "waiting": pending = .ready(info); installNow = InstallBlock {}; waitingFor = ["Inbox watcher"]
        default: pending = .ready(info); installNow = InstallBlock {}
        }
        #endif
    }
}

/// Sparkle's install-now block, kept until Restart.
struct InstallBlock: @unchecked Sendable {
    let run: () -> Void
}

/// Sparkle's updater delegate. Sparkle calls it on the main thread.
private final class UpdaterDelegate: NSObject, SPUUpdaterDelegate {
    /// A downloaded update: Piopio takes over reminding you (the chip) and keeps the block that installs it now.
    /// Sparkle still installs it when the app quits.
    func updater(_ updater: SPUUpdater, willInstallUpdateOnQuit item: SUAppcastItem, immediateInstallationBlock immediateInstallHandler: @escaping () -> Void) -> Bool {
        let info = UpdateInfo(item), block = InstallBlock(run: immediateInstallHandler)
        MainActor.assumeIsolated { AppUpdater.shared.ready(info, install: block) }
        return true
    }

    func updater(_ updater: SPUUpdater, didFinishUpdateCycleFor updateCheck: SPUUpdateCheck, error: (any Error)?) {
        let error = error.map { $0 as NSError }
        MainActor.assumeIsolated { AppUpdater.shared.finishedCycle(error: error) }
    }
}

/// Sparkle's window delegate (main actor). A scheduled check that finds an update it won't download (automatic installs
/// off) shows the chip instead of Sparkle's alert; the chip's preview opens Sparkle's window.
@MainActor private final class DriverDelegate: NSObject, @preconcurrency SPUStandardUserDriverDelegate {
    var supportsGentleScheduledUpdateReminders: Bool { true }

    func standardUserDriverShouldHandleShowingScheduledUpdate(_ update: SUAppcastItem, andInImmediateFocus immediateFocus: Bool) -> Bool {
        false
    }

    func standardUserDriverWillHandleShowingUpdate(_ handleShowingUpdate: Bool, forUpdate update: SUAppcastItem, state: SPUUserUpdateState) {
        guard !handleShowingUpdate else { return }
        AppUpdater.shared.available(UpdateInfo(update))
    }

    func standardUserDriverWillFinishUpdateSession() {
        AppUpdater.shared.sessionFinished()
    }
}

/// "Check for Updates…" in the app menu.
struct CheckForUpdatesButton: View {
    private let updater = AppUpdater.shared

    var body: some View {
        Button("Check for Updates…") { updater.checkForUpdates() }
            .disabled(!updater.canCheck)
    }
}
