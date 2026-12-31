import AppKit
import PiopioTranscript
import SwiftUI

/// The running app's log, live under the screen (docs/design/simulator-panel round 2, 2A): what it printed and its
/// errors, filtered to the app as simulator_logs does. On Xcode's simulators it reads the files simulator_run sends the
/// app's stdout and stderr to (~/Library/Caches/Piopio/simulator-output); Everything adds the app's own unified log.
/// On Android it follows `adb logcat --pid` of the app's process, again when the app starts anew.
@MainActor @Observable
final class AppLog {
    enum Filter: String, CaseIterable { case app = "App", errors = "Errors", everything = "Everything" }

    struct Line: Identifiable, Equatable {
        let id: Int
        let time: String
        let text: String
        let error: Bool
        /// A line only Everything shows (Android's framework lines, the app's own os_log lines).
        let system: Bool
    }

    private(set) var lines: [Line] = []
    /// A crash was seen: the drawer opens on Errors and the title says the app quit.
    private(set) var crashed = false
    var filter: Filter = .app
    /// Lines since you last looked, for the closed drawer's line.
    private(set) var unseen = 0
    var open = false { didSet { if open { unseen = 0 } } }

    @ObservationIgnored private var key: String?
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var process: Process?
    @ObservationIgnored private var next = 0

    var shown: [Line] {
        switch filter {
        case .app: lines.filter { !$0.system }
        case .errors: lines.filter(\.error)
        case .everything: lines
        }
    }

    /// Follows `bundle` on `device`; the same pair again changes nothing.
    func follow(device: PanelDevice?, bundle: String?) {
        let wanted = device.flatMap { d in bundle.map { "\(d.id) \($0)" } }
        guard wanted != key else { return }
        stop()
        key = wanted
        lines = []
        crashed = false
        unseen = 0
        guard let device, let bundle else { return }
        task = Task { [weak self] in
            if device.isAndroid { await self?.followAndroid(serial: device.serial, package: bundle) } else { await self?.followApple(udid: device.id, bundle: bundle) }
        }
    }

    func stop() {
        task?.cancel()
        task = nil
        process?.terminate()
        process = nil
        key = nil
    }

    func clear() {
        lines = []
        crashed = false
        unseen = 0
    }

    private func add(_ text: String, error: Bool, system: Bool = false, time: Date = .now) {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        next += 1
        lines.append(Line(id: next, time: Self.clock.string(from: time), text: clean, error: error, system: system))
        if lines.count > 600 { lines.removeFirst(lines.count - 600) }
        if !open, !system { unseen += 1 }
        if error, Self.crash(clean) {
            crashed = true
            filter = .errors
            open = true
        }
    }

    /// A line that says the app died: Swift's fatal errors, Objective-C's uncaught exceptions, Android's FATAL EXCEPTION.
    static func crash(_ line: String) -> Bool {
        line.contains("Fatal error") || line.contains("Terminating app due to uncaught exception") || line.contains("FATAL EXCEPTION") || line.contains("AndroidRuntime: Process:")
    }

    private static let clock: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "HH:mm:ss"
        return f
    }()

    // MARK: Xcode's simulators

    /// Tails the app's stdout and stderr files, every half second, from where they are now.
    private func followApple(udid: String, bundle: String) async {
        let dir = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Caches/Piopio/simulator-output")
        let safe = bundle.replacingOccurrences(of: #"[^\w.-]"#, with: "_", options: .regularExpression)
        let files = [(dir.appending(path: "\(udid)-\(safe).out.txt"), false), (dir.appending(path: "\(udid)-\(safe).err.txt"), true)]
        var offsets = [URL: UInt64]()
        var started = Date()
        while !Task.isCancelled {
            for (url, isErr) in files {
                guard let attributes = try? FileManager.default.attributesOfItem(atPath: url.path), let size = (attributes[.size] as? NSNumber)?.uint64Value else { continue }
                let modified = attributes[.modificationDate] as? Date ?? .distantPast
                var from = offsets[url] ?? 0
                // A new launch makes the file anew: start from its top. Files from before the panel looked are read whole once.
                if size < from { from = 0 }
                if offsets[url] == nil, modified < started.addingTimeInterval(-600) { offsets[url] = size; continue }
                guard size > from, let handle = try? FileHandle(forReadingFrom: url) else { offsets[url] = size; continue }
                try? handle.seek(toOffset: from)
                let data = handle.readData(ofLength: Int(size - from))
                try? handle.close()
                offsets[url] = size
                for line in String(decoding: data, as: UTF8.self).split(whereSeparator: \.isNewline) {
                    let text = String(line)
                    // The simulator runtime's own warning at every launch.
                    if text.hasPrefix("objc["), text.contains("is implemented in both") { continue }
                    add(text, error: isErr && (Self.crash(text) || text.lowercased().contains("error")) || Self.crash(text))
                }
            }
            started = .distantPast
            try? await Task.sleep(for: .milliseconds(500))
        }
    }

    // MARK: Android

    /// `adb logcat --pid` of the app's process, started again when the app gets a new process.
    private func followAndroid(serial: String?, package: String) async {
        guard let serial, let adb = AndroidTools.adb else { return }
        var pid = ""
        while !Task.isCancelled {
            let now = await AndroidTools.adb(serial, ["shell", "pidof", package]).output.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: " ").first.map(String.init) ?? ""
            if now != pid {
                pid = now
                process?.terminate()
                process = nil
                if !pid.isEmpty { startLogcat(adb: adb, serial: serial, pid: pid) }
            }
            try? await Task.sleep(for: .seconds(2))
        }
        process?.terminate()
    }

    private func startLogcat(adb: String, serial: String, pid: String) {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: adb)
        // From now on: -T with the device's own "now" is hard to get, so the last 200 lines, then live.
        p.arguments = ["-s", serial, "logcat", "-v", "time", "-T", "200", "--pid=\(pid)"]
        let out = Pipe()
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        let rest = Partial()
        out.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil; return }
            let text = rest.text + String(decoding: data, as: UTF8.self)
            var parts = text.components(separatedBy: "\n")
            rest.text = parts.removeLast()
            let lines = parts
            DispatchQueue.main.async {
                guard let self else { return }
                for line in lines { self.addLogcat(line) }
            }
        }
        try? p.run()
        process = p
    }

    /// "12-31 15:43:21.339 I/System.out( 1946): birds: 1": a print is the app's; E and F are errors; the rest is
    /// Everything's.
    private func addLogcat(_ line: String) {
        guard let m = line.firstMatch(of: /^\d\d-\d\d (\d\d:\d\d:\d\d)\.\d+ ([VDIWEF])\/([^(]+)\(\s*\d+\):\s?(.*)$/) else { return }
        let level = String(m.2), tag = m.3.trimmingCharacters(in: .whitespaces), text = String(m.4)
        let error = level == "E" || level == "F"
        let mine = tag == "System.out" || tag == "System.err" || error
        next += 1
        let shown = tag == "System.out" ? text : "\(tag): \(text)"
        lines.append(Line(id: next, time: String(m.1), text: shown, error: error, system: !mine))
        if lines.count > 600 { lines.removeFirst(lines.count - 600) }
        if !open, mine { unseen += 1 }
        if error, Self.crash(shown) || text.contains("FATAL EXCEPTION") {
            crashed = true
            filter = .errors
            open = true
        }
    }
}

/// The end of what logcat sent that isn't a whole line yet (only its read handler touches it, one call at a time).
private final class Partial: @unchecked Sendable {
    var text = ""
}

/// The drawer under the screen: one line closed (the app and its newest line), the log open, with App / Errors /
/// Everything, Copy, Clear and, after a crash, Send (the errors into your message).
struct LogDrawer: View {
    @Bindable var log: AppLog
    let app: String?
    let onSend: (String) -> Void
    /// The open log's height, dragged by its top edge and kept for next time; the screen above gives way.
    @AppStorage("simulatorLogHeight") private var height = 170.0
    @State private var dragFrom: Double?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            edge
            header
            if log.open { content }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// The top edge: a line, and while the log is open a handle a few points tall to drag it up or down.
    private var edge: some View {
        Rectangle().fill(Color.dsLine).frame(height: 0.5)
            .frame(maxWidth: .infinity)
            .padding(.vertical, log.open ? 3 : 0)
            .contentShape(Rectangle())
            .onHover { inside in
                guard log.open else { return }
                if inside { NSCursor.resizeUpDown.push() } else { NSCursor.pop() }
            }
            .gesture(DragGesture(minimumDistance: 1, coordinateSpace: .global)
                .onChanged { drag in
                    guard log.open else { return }
                    let from = dragFrom ?? height
                    dragFrom = from
                    height = min(max(from - drag.translation.height, 80), 520)
                }
                .onEnded { _ in dragFrom = nil })
            .padding(.vertical, log.open ? -3 : 0)
    }

    private var header: some View {
        HStack(spacing: 6) {
            Button { withAnimation(.easeOut(duration: 0.15)) { log.open.toggle() } } label: {
                HStack(spacing: 6) {
                    Image(systemName: log.open ? "chevron.down" : "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3).frame(width: 10)
                    Text("Log").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg)
                    if log.crashed { Text("\(app ?? "The app") quit").font(.system(size: 12)).foregroundStyle(Color.red) } else if let app { Text(app).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1) }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Spacer(minLength: 6)
            if log.open {
                if log.crashed {
                    Button { onSend(log.lines.filter(\.error).suffix(20).map { "\($0.time) \($0.text)" }.joined(separator: "\n")) } label: { Image(systemName: "paperplane") }
                        .buttonStyle(IconButtonStyle(size: 24)).help("Put the errors in your message")
                }
                Button {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(log.shown.map { "\($0.time) \($0.text)" }.joined(separator: "\n"), forType: .string)
                } label: { Image(systemName: "doc.on.doc") }
                    .buttonStyle(IconButtonStyle(size: 24)).help("Copy the log")
                Button { log.clear() } label: { Image(systemName: "trash") }
                    .buttonStyle(IconButtonStyle(size: 24)).help("Clear")
            } else if let last = log.lines.last(where: { !$0.system }) {
                Text(log.unseen > 0 ? "\(log.unseen) new · \(last.text)" : last.text)
                    .font(.system(size: 11)).foregroundStyle(last.error ? Color.red : Color.dsFg3).lineLimit(1).truncationMode(.tail)
            } else if app == nil {
                Text("Run the app to see its log").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
            }
        }
        .padding(.horizontal, 10)
        .frame(height: 30)
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 4) {
                ForEach(AppLog.Filter.allCases, id: \.self) { f in
                    Button(f.rawValue) { log.filter = f }
                        .buttonStyle(.plain)
                        .font(.system(size: 11))
                        .foregroundStyle(log.filter == f ? Color.dsFg : Color.dsFg2)
                        .padding(.horizontal, 8).padding(.vertical, 2)
                        .background(log.filter == f ? Color.dsChip : Color.clear, in: Capsule())
                        .overlay(Capsule().strokeBorder(Color.dsLine, lineWidth: 0.5))
                }
            }
            .padding(.horizontal, 10)
            ScrollViewReader { reader in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 1) {
                        ForEach(log.shown) { line in
                            (Text(line.time + " ").foregroundStyle(Color.dsFg3) + Text(line.text).foregroundStyle(line.error ? Color.red : Color.dsFg2))
                                .font(.system(size: 10.5, design: .monospaced))
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .id(line.id)
                        }
                    }
                    .padding(.horizontal, 10).padding(.bottom, 8)
                }
                .onChange(of: log.shown.last?.id) { _, id in if let id { reader.scrollTo(id, anchor: .bottom) } }
                .onAppear { if let id = log.shown.last?.id { reader.scrollTo(id, anchor: .bottom) } }
            }
            .frame(height: height)
        }
    }
}
