import AVFoundation
import Foundation
import Observation
import PiopioKit
import Speech

/// Hearing for dictation (docs/spec/42 §3, VC1): the microphone through Apple's on-device `DictationTranscriber`, with
/// the project's words as context. It only hears: what lands in the box is `TextViewDictation`'s, and Tidy runs after.
///
/// Chosen in VC0 (docs/spikes/vc0): `DictationTranscriber` because it uses the words (`SpeechTranscriber` ignores
/// them), a 0.8 s silence after you stop because it drops the last words without one, no Speech Recognition prompt
/// (the analyzer doesn't need it), and `AVAudioEngine` with a converter rather than macOS 27's capture provider, so it
/// works from macOS 26.
@MainActor @Observable
final class Dictation {
    enum Phase: Equatable {
        case idle
        /// Downloading the language's model the first time (its share done, when known).
        case preparing(Double?)
        case listening
        /// Stopped: the last words settling.
        case finishing
    }

    enum Failure: Error, Equatable {
        case microphoneDenied
        case unsupported(String)
        case noAudio
        case other(String)

        var message: String {
            switch self {
            case .microphoneDenied: "The microphone is off for Piopio in System Settings › Privacy & Security › Microphone."
            case .unsupported(let language): "Dictation in \(language) isn't available on this Mac."
            case .noAudio: "There's no microphone to listen with."
            case .other(let detail): "Dictation stopped: \(detail)"
            }
        }
    }

    private(set) var phase: Phase = .idle
    /// The microphone's level, 0…1, for the capsule's meter.
    private(set) var level: Float = 0
    private(set) var startedAt = Date()
    /// The language being heard (es_ES).
    private(set) var locale: Locale?

    /// Every change: the final words so far, whole, and the words that may still change.
    var onText: ((_ finals: String, _ volatile: String) -> Void)?

    private var analyzer: SpeechAnalyzer?
    private var transcriber: DictationTranscriber?
    private var input: AsyncStream<AnalyzerInput>.Continuation?
    private var format: AVAudioFormat?
    private var feeder: AudioFeeder?
    private var results: Task<Void, Never>?
    private var finals = ""
    private var generation = 0

    var isActive: Bool { phase != .idle }

    static var microphoneStatus: AVAuthorizationStatus { AVCaptureDevice.authorizationStatus(for: .audio) }

    /// PIOPIO_DEMO_DICTATION_FILE (local builds only): hear this audio file at its own pace instead of the microphone,
    /// and stop at its end, so captures and smoke tests can dictate without a voice.
    private static var demoFile: URL? {
        guard DebugAutomation.enabled, let path = ProcessInfo.processInfo.environment["PIOPIO_DEMO_DICTATION_FILE"] else { return nil }
        return URL(fileURLWithPath: path)
    }

    /// Starts listening in `language` (an identifier such as es_ES), with `words` as context. Asks for the microphone
    /// the first time, and downloads the language's model if it isn't on the Mac yet.
    func start(language: String, words: [String], onEnd: @escaping @MainActor (_ finals: String, _ failure: Failure?) -> Void) async {
        guard phase == .idle else { return }
        generation += 1
        let mine = generation
        finals = ""
        level = 0
        phase = .preparing(nil)
        do {
            if Self.demoFile == nil {
                if Self.microphoneStatus == .notDetermined { _ = await AVCaptureDevice.requestAccess(for: .audio) }
                guard Self.microphoneStatus == .authorized else { throw Failure.microphoneDenied }
            }
            let asked = Locale(identifier: language)
            guard let locale = await DictationTranscriber.supportedLocale(equivalentTo: asked) else {
                throw Failure.unsupported(asked.localizedString(forIdentifier: language) ?? language)
            }
            let transcriber = DictationTranscriber(locale: locale, contentHints: [], transcriptionOptions: [.punctuation],
                                                   reportingOptions: [.volatileResults, .frequentFinalization], attributeOptions: [])
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
                let progress = request.progress
                let watch = Task { @MainActor [weak self] in
                    while !Task.isCancelled, let self, self.generation == mine {
                        self.phase = .preparing(progress.totalUnitCount > 0 ? progress.fractionCompleted : nil)
                        try? await Task.sleep(for: .milliseconds(200))
                    }
                }
                defer { watch.cancel() }
                try await request.downloadAndInstall()
            }
            guard generation == mine else { return }

            let feeder = try AudioFeeder(file: Self.demoFile)
            guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber], considering: feeder.naturalFormat)
            else { throw Failure.noAudio }
            let analyzer = SpeechAnalyzer(modules: [transcriber])
            if !words.isEmpty {
                let context = AnalysisContext()
                context.contextualStrings[.general] = words
                try await analyzer.setContext(context)
            }
            try await analyzer.prepareToAnalyze(in: format)
            guard generation == mine else { return }

            let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
            self.analyzer = analyzer
            self.transcriber = transcriber
            self.input = input
            self.format = format
            self.feeder = feeder
            self.locale = locale
            results = Task { @MainActor [weak self] in
                var failure: Failure?
                var volatile = ""
                do {
                    for try await result in transcriber.results {
                        guard let self, self.generation == mine else { return }
                        let text = String(result.text.characters)
                        if result.isFinal { self.finals += text; volatile = "" } else { volatile = text }
                        self.onText?(Self.trimStart(self.finals), Self.trimStart(self.finals).isEmpty ? Self.trimStart(volatile) : volatile)
                    }
                } catch { failure = .other(error.localizedDescription) }
                guard let self, self.generation == mine else { return }
                let heard = Self.trimStart(self.finals)
                self.reset()
                onEnd(heard, failure)
            }
            try await analyzer.start(inputSequence: stream)
            startedAt = Date()
            phase = .listening
            try feeder.start(converting: format, into: input, level: { [weak self] value in
                Task { @MainActor in if self?.generation == mine { self?.level = value } }
            }, ended: { [weak self] in
                Task { @MainActor in if self?.generation == mine { await self?.stop() } }
            })
        } catch {
            guard generation == mine else { return }
            let failure = error as? Failure ?? .other(error.localizedDescription)
            reset()
            onEnd("", failure)
        }
    }

    /// Stops listening; the last words arrive through `onText`, then `start`'s `onEnd` gets them all.
    func stop() async {
        guard phase == .listening || isPreparing else {
            if isPreparing { cancel() }
            return
        }
        phase = .finishing
        feeder?.stop()
        // DictationTranscriber drops the last words when the audio ends right after them (VC0, finding 3).
        if let format, let quiet = AudioFeeder.silence(0.8, format) { input?.yield(AnalyzerInput(buffer: quiet)) }
        input?.finish()
        do { try await analyzer?.finalizeAndFinishThroughEndOfInput() } catch { await analyzer?.cancelAndFinishNow() }
    }

    /// Drops everything: nothing more reaches the box, and `onEnd` isn't called.
    func cancel() {
        generation += 1
        feeder?.stop()
        input?.finish()
        let analyzer = self.analyzer
        Task { await analyzer?.cancelAndFinishNow() }
        reset()
    }

    private var isPreparing: Bool { if case .preparing = phase { true } else { false } }

    private func reset() {
        results = nil
        analyzer = nil
        transcriber = nil
        input = nil
        feeder = nil
        format = nil
        level = 0
        phase = .idle
    }

    private static func trimStart(_ text: String) -> String {
        String(text.drop { $0.isWhitespace })
    }
}

/// The audio side, apart from the main actor: the microphone's tap (or a file, for demos), converted to the format the
/// analyzer wants. The tap runs on Core Audio's thread.
final class AudioFeeder: @unchecked Sendable {
    private let engine = AVAudioEngine()
    private let file: AVAudioFile?
    private var reading: Task<Void, Never>?
    let naturalFormat: AVAudioFormat

    init(file url: URL?) throws {
        if let url {
            let file = try AVAudioFile(forReading: url)
            self.file = file
            naturalFormat = file.processingFormat
        } else {
            file = nil
            let format = engine.inputNode.outputFormat(forBus: 0)
            guard format.sampleRate > 0, format.channelCount > 0 else { throw Dictation.Failure.noAudio }
            naturalFormat = format
        }
    }

    func start(converting format: AVAudioFormat, into input: AsyncStream<AnalyzerInput>.Continuation,
               level: @escaping @Sendable (Float) -> Void, ended: @escaping @Sendable () -> Void) throws {
        guard let converter = AVAudioConverter(from: naturalFormat, to: format) else { throw Dictation.Failure.noAudio }
        var lastLevel = Date.distantPast
        let each: (AVAudioPCMBuffer) -> Void = { buffer in
            if let out = Self.convert(buffer, converter, format) { input.yield(AnalyzerInput(buffer: out)) }
            if Date().timeIntervalSince(lastLevel) > 0.06 {
                lastLevel = Date()
                level(Self.level(buffer))
            }
        }
        if let file {
            // A demo file, at its own pace: a tenth of a second every tenth of a second, then it ends by itself.
            reading = Task.detached {
                let chunk = AVAudioFrameCount(file.processingFormat.sampleRate / 10)
                while !Task.isCancelled, let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: chunk),
                      (try? file.read(into: buffer, frameCount: chunk)) != nil, buffer.frameLength > 0 {
                    each(buffer)
                    try? await Task.sleep(for: .milliseconds(100))
                }
                if !Task.isCancelled { ended() }
            }
            return
        }
        engine.inputNode.installTap(onBus: 0, bufferSize: 2048, format: naturalFormat) { buffer, _ in each(buffer) }
        engine.prepare()
        try engine.start()
    }

    func stop() {
        reading?.cancel()
        if file == nil, engine.isRunning {
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
        }
    }

    static func convert(_ buffer: AVAudioPCMBuffer, _ converter: AVAudioConverter, _ format: AVAudioFormat) -> AVAudioPCMBuffer? {
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate + 32)
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return nil }
        var given = false
        var error: NSError?
        converter.convert(to: out, error: &error) { _, status in
            if given { status.pointee = .noDataNow; return nil }
            given = true
            status.pointee = .haveData
            return buffer
        }
        return error == nil && out.frameLength > 0 ? out : nil
    }

    static func silence(_ seconds: Double, _ format: AVAudioFormat) -> AVAudioPCMBuffer? {
        let frames = AVAudioFrameCount(seconds * format.sampleRate)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return nil }
        buffer.frameLength = frames
        for b in UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList) where b.mData != nil {
            memset(b.mData!, 0, Int(b.mDataByteSize))
        }
        return buffer
    }

    /// Loudness for the meter: the RMS of the first channel, scaled so speech fills most of it.
    static func level(_ buffer: AVAudioPCMBuffer) -> Float {
        guard buffer.frameLength > 0 else { return 0 }
        var sum: Float = 0
        let n = Int(buffer.frameLength)
        if let data = buffer.floatChannelData?[0] {
            for i in 0..<n { sum += data[i] * data[i] }
        } else if let data = buffer.int16ChannelData?[0] {
            for i in 0..<n { let v = Float(data[i]) / 32768; sum += v * v }
        }
        return min(1, (sum / Float(n)).squareRoot() * 8)
    }
}
