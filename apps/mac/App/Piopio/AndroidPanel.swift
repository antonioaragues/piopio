import AppKit
import CoreMedia
import SwiftUI
import VideoToolbox

/// Android's emulators for the Simulator panel (docs/spec/68 S6): the user's SDK, found where the engine finds it
/// (packages/engine/src/tools/android.ts), its virtual devices, and adb for the rest. The screen comes as screenrecord's
/// H.264 stream, decoded by VideoToolbox into IOSurfaces a layer shows as the frames arrive (as the simulator's screen
/// is); touches are `input motionevent`, so a drag is live, and keys `input text` and `keyevent`. Nothing here needs a
/// permission or the emulator's window.
enum AndroidTools {
    struct Device: Sendable, Hashable {
        let avd: String
        let api: Int?
        let serial: String?
        var name: String { avd.replacingOccurrences(of: "_", with: " ") }
    }

    /// ANDROID_HOME, else ANDROID_SDK_ROOT, else ~/Library/Android/sdk, if it has adb.
    static let sdk: URL? = {
        let env = ProcessInfo.processInfo.environment
        let home = FileManager.default.homeDirectoryForCurrentUser
        for root in [env["ANDROID_HOME"], env["ANDROID_SDK_ROOT"], home.appending(path: "Library/Android/sdk").path].compactMap({ $0 }) {
            let url = URL(fileURLWithPath: root)
            if FileManager.default.isExecutableFile(atPath: url.appending(path: "platform-tools/adb").path) { return url }
        }
        return nil
    }()

    static var adb: String? { sdk?.appending(path: "platform-tools/adb").path }
    static var emulator: String? { sdk.map { $0.appending(path: "emulator/emulator").path }.flatMap { FileManager.default.isExecutableFile(atPath: $0) ? $0 : nil } }

    /// Runs a tool and gives its exit status and output, off the main thread.
    static func run(_ tool: String, _ args: [String]) async -> (status: Int32, output: Data) {
        await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async {
                let p = Process()
                p.executableURL = URL(fileURLWithPath: tool)
                p.arguments = args
                let out = Pipe()
                p.standardOutput = out
                p.standardError = FileHandle.nullDevice
                do { try p.run() } catch { return done.resume(returning: (-1, Data())) }
                let data = out.fileHandleForReading.readDataToEndOfFile()
                p.waitUntilExit()
                done.resume(returning: (p.terminationStatus, data))
            }
        }
    }

    static func adb(_ serial: String?, _ args: [String]) async -> (status: Int32, output: String) {
        guard let adb else { return (-1, "") }
        let r = await run(adb, (serial.map { ["-s", $0] } ?? []) + args)
        return (r.status, String(decoding: r.output, as: UTF8.self))
    }

    /// The virtual devices, with the serial of those running.
    static func devices() async -> [Device] {
        guard let emulator else { return [] }
        let listed = String(decoding: await run(emulator, ["-list-avds"]).output, as: UTF8.self)
        let avds = listed.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && !$0.hasPrefix("INFO") && !$0.contains(" ") }
        // adb's emu answers end lines with \r\n, one Character in Swift: split on newlines, never on "\n".
        let running = await adb(nil, ["devices"]).output
        var serials: [String: String] = [:]
        for line in running.split(whereSeparator: \.isNewline) {
            let parts = line.split(whereSeparator: \.isWhitespace)
            guard parts.count >= 2, parts[1] == "device", parts[0].hasPrefix("emulator-") else { continue }
            let serial = String(parts[0])
            if let avd = await adb(serial, ["emu", "avd", "name"]).output.split(whereSeparator: \.isNewline).first?.trimmingCharacters(in: .whitespacesAndNewlines), !avd.isEmpty { serials[avd] = serial }
        }
        let home = FileManager.default.homeDirectoryForCurrentUser
        return avds.map { avd in
            let config = (try? String(contentsOf: home.appending(path: ".android/avd/\(avd).avd/config.ini"), encoding: .utf8)) ?? ""
            let api = config.firstMatch(of: /image\.sysdir\.1\s*=\s*system-images[\/\\]android-(\d+)/).flatMap { Int($0.1) }
            return Device(avd: avd, api: api, serial: serials[avd])
        }
    }

    /// Starts the virtual device and waits until Android has booted (four minutes at most).
    /// Starts the virtual device and waits until Android has booted; why not, when it doesn't (68 §4.11). The emulator's
    /// output goes to a file, read when it ends before showing up in adb: no disk, a broken AVD…
    static func boot(_ avd: String) async -> String? {
        guard let emulator else { return "The SDK has no emulator: add it in Android Studio › SDK Manager › SDK Tools." }
        let log = FileManager.default.temporaryDirectory.appending(path: "piopio-emulator-\(UUID().uuidString).log")
        FileManager.default.createFile(atPath: log.path, contents: nil)
        let out = try? FileHandle(forWritingTo: log)
        let p = Process()
        p.executableURL = URL(fileURLWithPath: emulator)
        p.arguments = ["-avd", avd, "-no-snapshot-save", "-no-boot-anim"]
        p.standardOutput = out ?? FileHandle.nullDevice
        p.standardError = out ?? FileHandle.nullDevice
        do { try p.run() } catch { return "The emulator couldn't be started: \(error.localizedDescription)" }
        try? out?.close()
        var watching = true
        for _ in 0..<120 {
            try? await Task.sleep(for: .seconds(2))
            let serial = await devices().first(where: { $0.avd == avd })?.serial
            if watching, !p.isRunning {
                guard serial != nil else { return "\(avd.replacingOccurrences(of: "_", with: " ")) stopped while starting: " + failure((try? String(contentsOf: log, encoding: .utf8)) ?? "") }
                watching = false
            }
            guard let serial else { continue }
            if await adb(serial, ["shell", "getprop", "sys.boot_completed"]).output.trimmingCharacters(in: .whitespacesAndNewlines) == "1" { return nil }
        }
        return "\(avd.replacingOccurrences(of: "_", with: " ")) didn't finish starting in 4 minutes."
    }

    /// Why the emulator stopped, from its output: its FATAL / ERROR lines, else its last ones, and what to do when the
    /// disk is full (as the engine's emulatorFailure, packages/engine/src/tools/android.ts).
    nonisolated static func failure(_ output: String) -> String {
        let lines = output.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        let bad = lines.filter { $0.range(of: #"\b(FATAL|ERROR|PANIC)\b"#, options: .regularExpression) != nil }
            .map { $0.replacingOccurrences(of: #"^(?:emulator:\s*)?(?:FATAL|ERROR|PANIC)\s*[|:]\s*"#, with: "", options: .regularExpression) }
        let said = String((bad.isEmpty ? lines : bad).suffix(3).joined(separator: " ").prefix(600))
        let disk = output.range(of: #"not enough (disk )?space|no space left|disk (is )?full|ENOSPC|insufficient (disk )?space"#, options: [.regularExpression, .caseInsensitive]) != nil
        return [said.isEmpty ? "it gave no reason." : said, disk ? "The disk is nearly full: free some space, then try again." : ""].filter { !$0.isEmpty }.joined(separator: " ")
    }

    static func shutDown(_ serial: String) async { _ = await adb(serial, ["emu", "kill"]) }

    static func appearance(_ dark: Bool, _ serial: String) async { _ = await adb(serial, ["shell", "cmd", "uimode", "night", dark ? "yes" : "no"]) }

    /// The screen as a PNG.
    static func picture(_ serial: String) async -> Data? {
        guard let adb else { return nil }
        let r = await run(adb, ["-s", serial, "exec-out", "screencap", "-p"])
        return r.status == 0 && !r.output.isEmpty ? r.output : nil
    }

    /// Android's key codes for the panel's buttons and the Mac's keys (KeyEvent.KEYCODE_*).
    static let home = 3, back = 4

    /// How the device is turned, in quarter turns counterclockwise (Surface.ROTATION_*): user_rotation while the
    /// sensor's own turning is off, as simulator_rotate and Rotate Left leave it; upright otherwise.
    static func turn(_ serial: String) async -> Int {
        let auto = await adb(serial, ["shell", "settings", "get", "system", "accelerometer_rotation"]).output.trimmingCharacters(in: .whitespacesAndNewlines)
        guard auto == "0" else { return 0 }
        return Int(await adb(serial, ["shell", "settings", "get", "system", "user_rotation"]).output.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
    }

    static func rotate(_ serial: String, _ turn: Int) async {
        _ = await adb(serial, ["shell", "settings put system accelerometer_rotation 0 && settings put system user_rotation \(turn)"])
    }

    /// The screen in pixels (`wm size`).
    static func size(_ serial: String) async -> CGSize? {
        let said = await adb(serial, ["shell", "wm", "size"]).output
        guard let m = said.split(whereSeparator: \.isNewline).reversed().compactMap({ $0.firstMatch(of: /size:\s*(\d+)x(\d+)/) }).first, let w = Double(m.1), let h = Double(m.2) else { return nil }
        return CGSize(width: w, height: h)
    }
}

/// Touches and keys for Android go out one at a time, in order, off the main thread.
final class AndroidInput: @unchecked Sendable {
    static let shared = AndroidInput()
    private let queue = DispatchQueue(label: "app.piopio.android-input", qos: .userInitiated)
    private var pendingMove = false
    private let lock = NSLock()

    func send(_ serial: String, _ args: [String]) {
        queue.async { Self.blocking(serial, args) }
    }

    /// A finger moving: only the newest move waits, so a fast drag doesn't pile up behind adb.
    func move(_ serial: String, x: Int, y: Int) {
        lock.lock()
        let busy = pendingMove
        pendingMove = true
        lock.unlock()
        if busy { return }
        queue.async {
            self.lock.lock()
            self.pendingMove = false
            self.lock.unlock()
            Self.blocking(serial, ["shell", "input", "motionevent", "MOVE", String(x), String(y)])
        }
    }

    private static func blocking(_ serial: String, _ args: [String]) {
        guard let adb = AndroidTools.adb else { return }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: adb)
        p.arguments = ["-s", serial] + args
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        try? p.run()
        p.waitUntilExit()
    }
}

/// An Android device's screen, live while it shows.
struct AndroidScreen: NSViewRepresentable {
    let serial: String
    var turn = 0
    let onInput: () -> Void

    func makeNSView(context: Context) -> AndroidScreenView {
        let view = AndroidScreenView()
        view.onInput = onInput
        view.turn = turn
        view.serial = serial
        return view
    }

    func updateNSView(_ view: AndroidScreenView, context: Context) {
        view.onInput = onInput
        if view.serial != serial { view.serial = serial }
        if view.turn != turn { view.turn = turn }
    }

    static func dismantleNSView(_ view: AndroidScreenView, coordinator: ()) { view.serial = nil }
}

final class AndroidScreenView: NSView {
    var onInput: (() -> Void)?
    var serial: String? {
        didSet {
            guard serial != oldValue else { return }
            stop()
            device = nil
            start()
        }
    }
    /// Quarter turns counterclockwise. screenrecord keeps the shape it started with, so a turn starts it again, turned.
    var turn = 0 {
        didSet {
            guard turn != oldValue, serial != nil else { return }
            stop()
            needsLayout = true
            start()
        }
    }
    private let display = CALayer()
    private var device: CGSize?
    /// The screen as it's seen, turned.
    private var shown: CGSize? { device.map { turn % 2 == 1 ? CGSize(width: $0.height, height: $0.width) : $0 } }
    private var recorder: Process?
    private let decoder = H264Stream()
    private let frames = FrameDecoder()
    /// Parsing and decoding, one chunk after another.
    private let stream = DispatchQueue(label: "app.piopio.android-screen", qos: .userInteractive)
    /// The frame on screen, kept so its pixel buffer isn't handed back for the next one while it shows.
    private var current: CVPixelBuffer?
    private var generation = 0

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        display.contentsGravity = .resize
        display.cornerRadius = 7
        display.cornerCurve = .continuous
        display.masksToBounds = true
        display.borderWidth = 1
        layer?.addSublayer(display)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if window == nil { stop() } else { start() }
    }

    override func updateLayer() {
        super.updateLayer()
        display.borderColor = NSColor.separatorColor.cgColor
    }

    override func layout() {
        super.layout()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        display.frame = fitted
        CATransaction.commit()
    }

    /// As large as the view allows at the device's shape, never more than half its pixels.
    private var fitted: CGRect {
        guard let size = shown, size.width > 0, size.height > 0 else { return bounds }
        let fit = min(bounds.width / size.width, bounds.height / size.height, 0.5)
        let w = size.width * fit, h = size.height * fit
        return CGRect(x: (bounds.width - w) / 2, y: (bounds.height - h) / 2, width: w, height: h).integral
    }

    /// screenrecord's H.264 to the layer, while the view is in a window. On an Android that stops it after three minutes,
    /// it starts again.
    private func start() {
        guard let serial, window != nil, recorder == nil, let adb = AndroidTools.adb else { return }
        generation += 1
        let mine = generation
        Task { @MainActor [weak self] in
            guard let self, mine == self.generation else { return }
            if self.device == nil { self.device = await AndroidTools.size(serial); self.needsLayout = true }
            guard mine == self.generation, self.window != nil, self.recorder == nil else { return }
            let size = self.shown ?? CGSize(width: 1080, height: 2400)
            // Half the pixels, even numbers (the encoder wants them).
            let w = Int(size.width / 2) & ~1, h = Int(size.height / 2) & ~1
            let p = Process()
            p.executableURL = URL(fileURLWithPath: adb)
            p.arguments = ["-s", serial, "exec-out", "screenrecord", "--output-format=h264", "--size", "\(w)x\(h)", "--bit-rate", "6000000", "--time-limit", "0", "-"]
            let out = Pipe()
            p.standardOutput = out
            p.standardError = FileHandle.nullDevice
            let decoder = self.decoder, frames = self.frames, queue = self.stream
            decoder.reset()
            let show: @Sendable (CVPixelBuffer?) -> Void = { [weak self] frame in
                guard let frame else { return }
                let boxed = FrameBox(frame)
                DispatchQueue.main.async { self?.show(boxed.frame) }
            }
            out.fileHandleForReading.readabilityHandler = { handle in
                let chunk = handle.availableData
                if chunk.isEmpty { handle.readabilityHandler = nil; return }
                queue.async {
                    let mark = decoder.feedCount
                    show(frames.decode(decoder.feed(chunk)))
                    // screenrecord sends a frame only when the screen changes, and a unit ends only where the next one
                    // starts: with nothing more in 50 ms, the one waiting is whole, so it shows now, not at the next change.
                    queue.asyncAfter(deadline: .now() + 0.05) {
                        guard decoder.feedCount == mark + 1 else { return }
                        show(frames.decode(decoder.flush()))
                    }
                }
            }
            p.terminationHandler = { [weak self] _ in
                DispatchQueue.main.async {
                    guard let self, mine == self.generation else { return }
                    self.recorder = nil
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { if mine == self.generation { self.start() } }
                }
            }
            do { try p.run(); self.recorder = p } catch { self.recorder = nil }
        }
    }

    private func stop() {
        generation += 1
        recorder?.terminationHandler = nil
        (recorder?.standardOutput as? Pipe)?.fileHandleForReading.readabilityHandler = nil
        recorder?.terminate()
        recorder = nil
    }

    private func show(_ frame: CVPixelBuffer) {
        guard let surface = CVPixelBufferGetIOSurface(frame)?.takeUnretainedValue() else { return }
        current = frame
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        display.contents = surface
        CATransaction.commit()
    }

    // MARK: Your hands

    private func pixel(_ event: NSEvent) -> (Int, Int)? {
        guard let size = shown else { return nil }
        let p = convert(event.locationInWindow, from: nil)
        let r = display.frame
        let x = min(max((p.x - r.minX) / max(r.width, 1), 0), 1), y = min(max((p.y - r.minY) / max(r.height, 1), 0), 1)
        return (Int(x * size.width), Int(y * size.height))
    }

    private func motion(_ action: String, _ event: NSEvent) {
        guard let serial, let (x, y) = pixel(event) else { return }
        if action == "MOVE" { AndroidInput.shared.move(serial, x: x, y: y) } else { AndroidInput.shared.send(serial, ["shell", "input", "motionevent", action, String(x), String(y)]) }
    }

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        guard display.frame.contains(convert(event.locationInWindow, from: nil)) else { return }
        onInput?()
        motion("DOWN", event)
    }

    override func mouseDragged(with event: NSEvent) { motion("MOVE", event) }
    override func mouseUp(with event: NSEvent) { motion("UP", event) }

    override func keyDown(with event: NSEvent) {
        guard let serial else { return super.keyDown(with: event) }
        // Return, delete, tab, Esc (Back), the arrows and space as key events; plain ASCII as text.
        let codes: [UInt16: Int] = [36: 66, 51: 67, 48: 61, 53: AndroidTools.back, 49: 62, 123: 21, 124: 22, 125: 20, 126: 19, 117: 112]
        if let code = codes[event.keyCode] {
            onInput?()
            AndroidInput.shared.send(serial, ["shell", "input", "keyevent", String(code)])
            return
        }
        guard let text = event.characters, !text.isEmpty, text.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || ".,@_+-:/?=!".contains($0)) }) else { return super.keyDown(with: event) }
        onInput?()
        AndroidInput.shared.send(serial, ["shell", "input", "text", text])
    }
}

private struct FrameBox: @unchecked Sendable {
    let frame: CVPixelBuffer
    init(_ frame: CVPixelBuffer) { self.frame = frame }
}

/// H.264 samples to the newest frame, as an IOSurface-backed pixel buffer; a new format (a rotation) makes a new session.
final class FrameDecoder: @unchecked Sendable {
    private var session: VTDecompressionSession?
    private var format: CMFormatDescription?

    func decode(_ samples: [CMSampleBuffer]) -> CVPixelBuffer? {
        var newest: CVPixelBuffer?
        for sample in samples {
            guard let f = CMSampleBufferGetFormatDescription(sample) else { continue }
            if session == nil || format.map({ !CMFormatDescriptionEqual($0, otherFormatDescription: f) }) ?? true {
                if let session { VTDecompressionSessionInvalidate(session) }
                session = nil
                format = f
                let attributes: [CFString: Any] = [kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary, kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_32BGRA]
                VTDecompressionSessionCreate(allocator: nil, formatDescription: f, decoderSpecification: nil, imageBufferAttributes: attributes as CFDictionary, outputCallback: nil, decompressionSessionOut: &session)
            }
            guard let session else { continue }
            VTDecompressionSessionDecodeFrame(session, sampleBuffer: sample, flags: [], infoFlagsOut: nil) { status, _, image, _, _ in
                if status == noErr, let image { newest = image }
            }
        }
        if let session { VTDecompressionSessionWaitForAsynchronousFrames(session) }
        return newest
    }
}

/// An Annex B H.264 stream (start codes) as sample buffers: SPS and PPS make the format, each slice becomes a sample
/// with a length prefix.
final class H264Stream: @unchecked Sendable {
    private var buffer = Data()
    /// How many chunks came, so a flush knows whether more arrived since.
    private(set) var feedCount = 0
    private var sps: Data?
    private var pps: Data?
    private var format: CMVideoFormatDescription?
    private let lock = NSLock()

    func reset() {
        lock.lock(); defer { lock.unlock() }
        buffer = Data(); sps = nil; pps = nil; format = nil
    }

    /// The samples the new bytes complete.
    func feed(_ chunk: Data) -> [CMSampleBuffer] {
        lock.lock(); defer { lock.unlock() }
        feedCount += 1
        buffer.append(chunk)
        var samples: [CMSampleBuffer] = []
        let bytes = [UInt8](buffer)
        var starts: [(at: Int, length: Int)] = []
        var i = 0
        while i + 3 < bytes.count {
            if bytes[i] == 0, bytes[i + 1] == 0 {
                if bytes[i + 2] == 1 { starts.append((i, 3)); i += 3; continue }
                if bytes[i + 2] == 0, bytes[i + 3] == 1 { starts.append((i, 4)); i += 4; continue }
            }
            i += 1
        }
        guard starts.count >= 2 else { return [] }
        // Every unit but the last is whole; the last may still be arriving.
        for (n, start) in starts.dropLast().enumerated() {
            let from = start.at + start.length, to = starts[n + 1].at
            guard to > from else { continue }
            if let s = unit(Data(bytes[from..<to])) { samples.append(s) }
        }
        buffer = Data(bytes[starts.last!.at...])
        return samples
    }

    /// The unit waiting at the end, taken as whole (nothing more has come for a while).
    func flush() -> [CMSampleBuffer] {
        lock.lock(); defer { lock.unlock() }
        let bytes = [UInt8](buffer)
        let skip = bytes.starts(with: [0, 0, 0, 1]) ? 4 : bytes.starts(with: [0, 0, 1]) ? 3 : 0
        guard skip > 0, bytes.count > skip else { return [] }
        buffer = Data()
        return unit(Data(bytes[skip...])).map { [$0] } ?? []
    }

    private func unit(_ nal: Data) -> CMSampleBuffer? {
        guard let first = nal.first else { return nil }
        switch first & 0x1f {
        case 7:
            if sps != nal { sps = nal; format = nil }
            return nil
        case 8:
            if pps != nal { pps = nal; format = nil }
            return nil
        case 1, 5:
            if format == nil, let sps, let pps { format = Self.format(sps, pps) }
            guard let format else { return nil }
            return Self.sample(nal, format)
        default:
            return nil
        }
    }

    private static func format(_ sps: Data, _ pps: Data) -> CMVideoFormatDescription? {
        var result: CMVideoFormatDescription?
        sps.withUnsafeBytes { s in
            pps.withUnsafeBytes { p in
                guard let sb = s.bindMemory(to: UInt8.self).baseAddress, let pb = p.bindMemory(to: UInt8.self).baseAddress else { return }
                let pointers = [sb, pb]
                let sizes = [sps.count, pps.count]
                CMVideoFormatDescriptionCreateFromH264ParameterSets(allocator: kCFAllocatorDefault, parameterSetCount: 2, parameterSetPointers: pointers, parameterSetSizes: sizes, nalUnitHeaderLength: 4, formatDescriptionOut: &result)
            }
        }
        return result
    }

    private static func sample(_ nal: Data, _ format: CMVideoFormatDescription) -> CMSampleBuffer? {
        var length = UInt32(nal.count).bigEndian
        var data = Data(bytes: &length, count: 4)
        data.append(nal)
        var block: CMBlockBuffer?
        guard CMBlockBufferCreateWithMemoryBlock(allocator: kCFAllocatorDefault, memoryBlock: nil, blockLength: data.count, blockAllocator: kCFAllocatorDefault, customBlockSource: nil, offsetToData: 0, dataLength: data.count, flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block) == noErr, let block else { return nil }
        let copied = data.withUnsafeBytes { CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block, offsetIntoDestination: 0, dataLength: data.count) }
        guard copied == noErr else { return nil }
        var sample: CMSampleBuffer?
        var size = data.count
        guard CMSampleBufferCreateReady(allocator: kCFAllocatorDefault, dataBuffer: block, formatDescription: format, sampleCount: 1, sampleTimingEntryCount: 0, sampleTimingArray: nil, sampleSizeEntryCount: 1, sampleSizeArray: &size, sampleBufferOut: &sample) == noErr, let sample else { return nil }
        if let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: true), CFArrayGetCount(attachments) > 0 {
            let dict = unsafeBitCast(CFArrayGetValueAtIndex(attachments, 0), to: CFMutableDictionary.self)
            CFDictionarySetValue(dict, Unmanaged.passUnretained(kCMSampleAttachmentKey_DisplayImmediately).toOpaque(), Unmanaged.passUnretained(kCFBooleanTrue).toOpaque())
        }
        return sample
    }
}
