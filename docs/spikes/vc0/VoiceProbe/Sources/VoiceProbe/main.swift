import AVFoundation
import Foundation
import Speech

// Spike VC0 (docs/spec/42 §10, docs/spikes/vc0/README.md): what dictation rests on, measured on this Mac with Apple's
// on-device transcribers (macOS 26's SpeechAnalyzer), before anything goes into the app.
//
//   VoiceProbe check                       Permissions, which transcribers run here, which languages, what's installed
//   VoiceProbe install <locale>…           Downloads the language models both transcribers need
//   VoiceProbe record <dir> [--redo]       Shows each sentence of sentences.tsv and records you saying it as <id>.wav
//   VoiceProbe synth <dir>                 The same sentences said by a system voice, to try the harness without you
//   VoiceProbe file <audio> [opts]         One file: the text, how long it took, the first partial result
//   VoiceProbe score <dir> [opts]          Every recording, each transcriber with and without words: a Markdown table
//   VoiceProbe mic [opts]                  Live from the microphone, grey (volatile) and final as they come; Enter stops
//
// Options: --locale es-ES (file, mic), --engine speech|dictation (file, mic; score runs both), --words <file> (one word
// or phrase a line; default ../words.txt), --context (file, mic: pass the words), --sentences <tsv> (default
// ../sentences.tsv). Audio is never kept beyond the files you record yourself.

setvbuf(stdout, nil, _IOLBF, 0)

let spikeDir = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
    .deletingLastPathComponent().deletingLastPathComponent()

func fail(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

var args = Array(CommandLine.arguments.dropFirst())
func option(_ name: String) -> String? {
    guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
    let value = args[i + 1]
    args.removeSubrange(i...(i + 1))
    return value
}
func flag(_ name: String) -> Bool {
    guard let i = args.firstIndex(of: name) else { return false }
    args.remove(at: i)
    return true
}

func now() -> Double { ProcessInfo.processInfo.systemUptime }
func ms(_ seconds: Double) -> String { String(format: "%.0f ms", seconds * 1000) }

// MARK: Engines

enum Engine: String, CaseIterable { case speech, dictation }

struct Piece { let text: String; let final: Bool; let start: Double; let end: Double }

/// `live` asks for volatile (grey) results, as the composer would show them while you speak.
func makeModule(_ engine: Engine, _ locale: Locale, live: Bool) -> any SpeechModule {
    switch engine {
    case .speech:
        return SpeechTranscriber(locale: locale, transcriptionOptions: [],
                                 reportingOptions: live ? [.volatileResults, .fastResults] : [],
                                 attributeOptions: [.audioTimeRange])
    case .dictation:
        return DictationTranscriber(locale: locale, contentHints: [], transcriptionOptions: [.punctuation],
                                    reportingOptions: live ? [.volatileResults, .frequentFinalization] : [],
                                    attributeOptions: [.audioTimeRange])
    }
}

func pieces(of module: any SpeechModule) -> AsyncThrowingStream<Piece, Error> {
    AsyncThrowingStream { continuation in
        Task {
            do {
                if let m = module as? SpeechTranscriber {
                    for try await r in m.results {
                        continuation.yield(Piece(text: String(r.text.characters), final: r.isFinal,
                                                 start: r.range.start.seconds, end: r.range.end.seconds))
                    }
                } else if let m = module as? DictationTranscriber {
                    for try await r in m.results {
                        continuation.yield(Piece(text: String(r.text.characters), final: r.isFinal,
                                                 start: r.range.start.seconds, end: r.range.end.seconds))
                    }
                }
                continuation.finish()
            } catch { continuation.finish(throwing: error) }
        }
    }
}

func resolve(_ engine: Engine, _ identifier: String) async -> Locale? {
    let asked = Locale(identifier: identifier)
    switch engine {
    case .speech: return await SpeechTranscriber.supportedLocale(equivalentTo: asked)
    case .dictation: return await DictationTranscriber.supportedLocale(equivalentTo: asked)
    }
}

func ensureAssets(_ module: any SpeechModule, _ label: String) async throws {
    guard let request = try await AssetInventory.assetInstallationRequest(supporting: [module]) else { return }
    print("Downloading the model for \(label)…")
    let t0 = now()
    try await request.downloadAndInstall()
    print("  installed in \(String(format: "%.1f s", now() - t0))")
}

func loadWords(_ path: String?) -> [String] {
    let url = path.map { URL(fileURLWithPath: $0) } ?? spikeDir.appendingPathComponent("words.txt")
    guard let text = try? String(contentsOf: url, encoding: .utf8) else { return [] }
    return text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }
        .filter { !$0.isEmpty && !$0.hasPrefix("#") }
}

func context(_ words: [String]) -> AnalysisContext {
    let context = AnalysisContext()
    context.contextualStrings[.general] = words
    return context
}

// MARK: Files

struct FileResult { let text: String; let seconds: Double; let firstPartial: Double?; let audioSeconds: Double }

func transcribe(_ url: URL, _ engine: Engine, _ locale: Locale, words: [String]?) async throws -> FileResult {
    let module = makeModule(engine, locale, live: false)
    try await ensureAssets(module, "\(engine.rawValue) \(locale.identifier)")
    let file = try AVAudioFile(forReading: url)
    let audioSeconds = Double(file.length) / file.processingFormat.sampleRate
    let analyzer = SpeechAnalyzer(modules: [module])
    if let words, !words.isEmpty { try await analyzer.setContext(context(words)) }
    let t0 = now()
    let collector = Task { () throws -> (String, Double?) in
        var finals: [String] = []
        var first: Double?
        for try await piece in pieces(of: module) {
            if first == nil { first = now() - t0 }
            if piece.final { finals.append(piece.text) }
        }
        return (finals.joined(), first)
    }
    if ProcessInfo.processInfo.environment["VC0_FINISH"] == "file" {
        try await analyzer.start(inputAudioFile: file, finishAfterFile: true)
    } else if let last = try await analyzer.analyzeSequence(from: file) {
        try await analyzer.finalizeAndFinish(through: last)
    } else {
        await analyzer.cancelAndFinishNow()
    }
    let (text, first) = try await collector.value
    return FileResult(text: text.trimmingCharacters(in: .whitespacesAndNewlines), seconds: now() - t0,
                      firstPartial: first, audioSeconds: audioSeconds)
}

// MARK: Scoring

/// Lower case, no accents, symbols as spaces; "punto"/"dot" and "arroba" dropped, so "sessions.ts" and "sessions punto
/// ts", "@Contable" and "arroba Contable" count the same. Scores the words, not the formatting Tidy will do.
func normalize(_ text: String) -> [String] {
    let folded = text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "es"))
    let spaced = String(folded.map { $0.isLetter || $0.isNumber ? $0 : " " })
    let dropped: Set<String> = ["punto", "dot", "arroba", "guion", "dash", "barra", "slash"]
    return spaced.split(separator: " ").map(String.init).filter { !dropped.contains($0) }
}

func wordErrors(_ reference: [String], _ hypothesis: [String]) -> Int {
    if reference.isEmpty { return hypothesis.count }
    var previous = Array(0...hypothesis.count)
    for (i, r) in reference.enumerated() {
        var row = [i + 1] + Array(repeating: 0, count: hypothesis.count)
        for (j, h) in hypothesis.enumerated() {
            row[j + 1] = min(previous[j + 1] + 1, row[j] + 1, previous[j] + (r == h ? 0 : 1))
        }
        previous = row
    }
    return previous[hypothesis.count]
}

func contains(_ words: [String], _ term: [String]) -> Bool {
    guard !term.isEmpty, term.count <= words.count else { return false }
    for i in 0...(words.count - term.count) where Array(words[i..<(i + term.count)]) == term { return true }
    return false
}

struct Sentence { let id: String; let locale: String; let kind: String; let say: String; let expected: String; let terms: [String] }

func loadSentences(_ path: String?) -> [Sentence] {
    let url = path.map { URL(fileURLWithPath: $0) } ?? spikeDir.appendingPathComponent("sentences.tsv")
    guard let text = try? String(contentsOf: url, encoding: .utf8) else { fail("No sentences at \(url.path)") }
    return text.split(separator: "\n").dropFirst().compactMap { line in
        let f = line.split(separator: "\t", omittingEmptySubsequences: false).map(String.init)
        guard f.count >= 6, !f[0].hasPrefix("#") else { return nil }
        return Sentence(id: f[0], locale: f[1], kind: f[2], say: f[3], expected: f[4],
                        terms: f[5].split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })
    }
}

func audio(for sentence: Sentence, in dir: URL) -> URL? {
    for ext in ["wav", "m4a", "aiff", "caf"] {
        let url = dir.appendingPathComponent("\(sentence.id).\(ext)")
        if FileManager.default.fileExists(atPath: url.path) { return url }
    }
    return nil
}

func cell(_ text: String) -> String { text.replacingOccurrences(of: "|", with: "\\|").replacingOccurrences(of: "\n", with: " ") }

// MARK: Microphone

final class Microphone {
    let engine = AVAudioEngine()
    var natural: AVAudioFormat { engine.inputNode.outputFormat(forBus: 0) }

    /// Each buffer as it comes, in the microphone's own format.
    func start(_ each: @escaping (AVAudioPCMBuffer) -> Void) throws {
        engine.inputNode.installTap(onBus: 0, bufferSize: 2048, format: natural) { buffer, _ in each(buffer) }
        engine.prepare()
        try engine.start()
    }

    func stop() {
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
    }
}

func convert(_ buffer: AVAudioPCMBuffer, with converter: AVAudioConverter, to format: AVAudioFormat) -> AVAudioPCMBuffer? {
    let ratio = format.sampleRate / buffer.format.sampleRate
    let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio + 32)
    guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return nil }
    var given = false
    var error: NSError?
    converter.convert(to: out, error: &error) { _, status in
        if given { status.pointee = .noDataNow; return nil }
        given = true
        status.pointee = .haveData
        return buffer
    }
    return error == nil ? out : nil
}

func silence(_ seconds: Double, _ format: AVAudioFormat) -> AVAudioPCMBuffer? {
    let frames = AVAudioFrameCount(seconds * format.sampleRate)
    guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return nil }
    buffer.frameLength = frames
    let list = UnsafeMutableAudioBufferListPointer(buffer.mutableAudioBufferList)
    for b in list where b.mData != nil { memset(b.mData!, 0, Int(b.mDataByteSize)) }
    return buffer
}

func microphoneAllowed() async -> Bool {
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: return true
    case .notDetermined: return await AVCaptureDevice.requestAccess(for: .audio)
    default: return false
    }
}

/// Waits for Enter on another thread; the returned task ends when it's pressed.
func waitForEnter() -> Task<String, Never> {
    Task.detached { readLine() ?? "" }
}

func level(_ buffer: AVAudioPCMBuffer) -> Float {
    guard let data = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
    var sum: Float = 0
    for i in 0..<Int(buffer.frameLength) { sum += data[i] * data[i] }
    return (sum / Float(buffer.frameLength)).squareRoot()
}

// MARK: Commands

func authorizationWord(_ status: SFSpeechRecognizerAuthorizationStatus) -> String {
    switch status {
    case .authorized: return "authorized"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "not asked"
    @unknown default: return "unknown"
    }
}

func check() async {
    let mic: String
    switch AVCaptureDevice.authorizationStatus(for: .audio) {
    case .authorized: mic = "authorized"
    case .denied: mic = "denied"
    case .restricted: mic = "restricted"
    case .notDetermined: mic = "not asked"
    @unknown default: mic = "unknown"
    }
    print("Microphone: \(mic)")
    print("Speech Recognition: \(authorizationWord(SFSpeechRecognizer.authorizationStatus())) (the analyzer may not need it: `file` shows)")
    print("SpeechTranscriber.isAvailable: \(SpeechTranscriber.isAvailable)")
    let wanted = ["es-ES", "es-MX", "es-US", "en-US", "en-GB"]
    for engine in Engine.allCases {
        let supported: [Locale]
        let installed: [Locale]
        switch engine {
        case .speech: supported = await SpeechTranscriber.supportedLocales; installed = await SpeechTranscriber.installedLocales
        case .dictation: supported = await DictationTranscriber.supportedLocales; installed = await DictationTranscriber.installedLocales
        }
        print("\n\(engine.rawValue): \(supported.count) languages, \(installed.count) installed")
        print("  installed: \(installed.map(\.identifier).sorted().joined(separator: ", "))")
        for id in wanted {
            let locale = await resolve(engine, id)
            var status = "unsupported"
            if let locale {
                switch await AssetInventory.status(forModules: [makeModule(engine, locale, live: false)]) {
                case .installed: status = "installed"
                case .supported: status = "supported, not downloaded"
                case .downloading: status = "downloading"
                case .unsupported: status = "unsupported"
                @unknown default: status = "unknown"
                }
            }
            print("  \(id) → \(locale?.identifier ?? "—"): \(status)")
        }
    }
    guard AVCaptureDevice.authorizationStatus(for: .audio) == .authorized else {
        print("\nMicrophone format: run `mic` once to allow the microphone first")
        return
    }
    let audioEngine = AVAudioEngine()
    let input = audioEngine.inputNode.outputFormat(forBus: 0)
    print("\nMicrophone format: \(Int(input.sampleRate)) Hz, \(input.channelCount) channel(s)")
    for engine in Engine.allCases {
        if let locale = await resolve(engine, "es-ES"),
           let best = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [makeModule(engine, locale, live: true)]) {
            print("Best format for \(engine.rawValue): \(Int(best.sampleRate)) Hz, \(best.channelCount) channel(s)")
        }
    }
}

func install(_ identifiers: [String]) async throws {
    for id in identifiers {
        for engine in Engine.allCases {
            guard let locale = await resolve(engine, id) else { print("\(engine.rawValue): \(id) unsupported"); continue }
            try await ensureAssets(makeModule(engine, locale, live: false), "\(engine.rawValue) \(locale.identifier)")
            print("\(engine.rawValue) \(locale.identifier): ready")
        }
    }
}

func file(_ path: String, engine: Engine, localeID: String, words: [String]?) async throws {
    guard let locale = await resolve(engine, localeID) else { fail("\(engine.rawValue) doesn't support \(localeID)") }
    let r = try await transcribe(URL(fileURLWithPath: path), engine, locale, words: words)
    print(r.text)
    print("\n\(engine.rawValue) \(locale.identifier)\(words == nil ? "" : ", with \(words!.count) words"): "
        + "\(String(format: "%.1f", r.audioSeconds)) s of audio in \(ms(r.seconds)) "
        + "(\(String(format: "%.0f", r.audioSeconds / max(r.seconds, 0.001)))× real time), first result after \(r.firstPartial.map(ms) ?? "—")")
}

func score(_ dirPath: String, sentencesPath: String?, words: [String]) async throws {
    let dir = URL(fileURLWithPath: dirPath)
    let sentences = loadSentences(sentencesPath)
    struct Row { let sentence: Sentence; let engine: Engine; let withWords: Bool; let errors: Int; let total: Int; let hits: Int; let seconds: Double; let text: String }
    var rows: [Row] = []
    for sentence in sentences {
        guard let url = audio(for: sentence, in: dir) else { print("skipped \(sentence.id): no recording"); continue }
        for engine in Engine.allCases {
            guard let locale = await resolve(engine, sentence.locale) else { continue }
            for withWords in [false, true] {
                let r = try await transcribe(url, engine, locale, words: withWords ? words : nil)
                let reference = normalize(sentence.expected)
                let hypothesis = normalize(r.text)
                let hits = sentence.terms.filter { contains(hypothesis, normalize($0)) }.count
                rows.append(Row(sentence: sentence, engine: engine, withWords: withWords,
                                errors: wordErrors(reference, hypothesis), total: reference.count, hits: hits,
                                seconds: r.seconds, text: r.text))
                print("\(sentence.id) \(engine.rawValue)\(withWords ? "+words" : ""): \(r.text)")
            }
        }
    }
    guard !rows.isEmpty else { fail("No recordings in \(dir.path)") }

    var out = "# VC0 scores\n\n"
    out += "Words wrong (WER) after folding case, accents, symbols and spoken \"punto\"/\"arroba\"; terms are the words "
    out += "that matter (file names, agents, English terms) found as said.\n\n"
    out += "## Summary\n\n| Kind | Transcriber | Words | WER | Terms found | Mean time |\n|---|---|---|---|---|---|\n"
    let kinds = ["all"] + Array(Set(sentences.map(\.kind))).sorted()
    for kind in kinds {
        for engine in Engine.allCases {
            for withWords in [false, true] {
                let group = rows.filter { ($0.sentence.kind == kind || kind == "all") && $0.engine == engine && $0.withWords == withWords }
                guard !group.isEmpty else { continue }
                let wer = Double(group.map(\.errors).reduce(0, +)) / Double(max(group.map(\.total).reduce(0, +), 1))
                let terms = group.map(\.sentence.terms.count).reduce(0, +)
                let hits = group.map(\.hits).reduce(0, +)
                let time = group.map(\.seconds).reduce(0, +) / Double(group.count)
                out += "| \(kind) | \(engine.rawValue) | \(withWords ? "yes" : "no") | \(String(format: "%.1f %%", wer * 100)) | "
                out += "\(hits)/\(terms) | \(ms(time)) |\n"
            }
        }
    }
    out += "\n## Each sentence\n\n| Id | Transcriber | Words | Errors | Terms | Heard |\n|---|---|---|---|---|---|\n"
    for row in rows {
        out += "| \(row.sentence.id) | \(row.engine.rawValue) | \(row.withWords ? "yes" : "no") | \(row.errors)/\(row.total) | "
        out += "\(row.hits)/\(row.sentence.terms.count) | \(cell(row.text)) |\n"
    }
    out += "\n## Expected\n\n| Id | Language | Kind | Expected | Terms |\n|---|---|---|---|---|\n"
    for s in sentences { out += "| \(s.id) | \(s.locale) | \(s.kind) | \(cell(s.expected)) | \(cell(s.terms.joined(separator: ", "))) |\n" }
    let report = dir.appendingPathComponent("scores.md")
    try out.write(to: report, atomically: true, encoding: .utf8)
    print("\nWrote \(report.path)")
}

func record(_ dirPath: String, sentencesPath: String?, redo: Bool) async throws {
    guard await microphoneAllowed() else { fail("The microphone isn't allowed for this terminal (System Settings › Privacy & Security › Microphone)") }
    let dir = URL(fileURLWithPath: dirPath)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let sentences = loadSentences(sentencesPath)
    print("\(sentences.count) sentences. For each: Enter starts, Enter stops. Speak as you would to Piopio, at your normal pace.")
    print("Type r and Enter after a take to record it again, s to skip one, q to stop.\n")
    var index = 0
    while index < sentences.count {
        let s = sentences[index]
        let url = dir.appendingPathComponent("\(s.id).wav")
        if !redo, FileManager.default.fileExists(atPath: url.path) { index += 1; continue }
        print("[\(index + 1)/\(sentences.count)] \(s.id) (\(s.locale), \(s.kind))")
        print("   Say: \(s.say)")
        print("   Enter to start…", terminator: "")
        let answer = await waitForEnter().value
        if answer == "q" { return }
        if answer == "s" { index += 1; continue }
        let mic = Microphone()
        let format = mic.natural
        let file = try AVAudioFile(forWriting: url, settings: format.settings, commonFormat: format.commonFormat, interleaved: format.isInterleaved)
        var peak: Float = 0
        try mic.start { buffer in
            try? file.write(from: buffer)
            peak = max(peak, level(buffer))
        }
        let t0 = now()
        print("   ● recording… Enter to stop", terminator: "")
        _ = await waitForEnter().value
        mic.stop()
        print("   saved \(String(format: "%.1f s", now() - t0))\(peak < 0.01 ? " — very quiet, check the input in System Settings › Sound" : "")")
        print("   Enter for the next one, r to record it again…", terminator: "")
        let next = await waitForEnter().value
        if next == "q" { return }
        if next != "r" { index += 1 }
    }
    print("\nDone. Now: VoiceProbe score \(dirPath)")
}

func synth(_ dirPath: String, sentencesPath: String?) throws {
    let dir = URL(fileURLWithPath: dirPath)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    for s in loadSentences(sentencesPath) {
        let voice = s.locale.hasPrefix("es") ? "Mónica" : "Samantha"
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/say")
        p.arguments = ["-v", voice, "-o", dir.appendingPathComponent("\(s.id).wav").path,
                       "--file-format=WAVE", "--data-format=LEI16@16000", s.say + " [[slnc 800]]"]
        try p.run()
        p.waitUntilExit()
        print("\(s.id): \(p.terminationStatus == 0 ? "ok" : "failed")")
    }
}

func mic(engine: Engine, localeID: String, words: [String]?, seconds: Double?) async throws {
    guard await microphoneAllowed() else { fail("The microphone isn't allowed for this terminal (System Settings › Privacy & Security › Microphone)") }
    guard let locale = await resolve(engine, localeID) else { fail("\(engine.rawValue) doesn't support \(localeID)") }
    let module = makeModule(engine, locale, live: true)
    try await ensureAssets(module, "\(engine.rawValue) \(locale.identifier)")
    let microphone = Microphone()
    guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module], considering: microphone.natural),
          let converter = AVAudioConverter(from: microphone.natural, to: format) else { fail("No audio format the transcriber takes") }
    let analyzer = SpeechAnalyzer(modules: [module])
    if let words, !words.isEmpty { try await analyzer.setContext(context(words)) }
    let tPrepare = now()
    try await analyzer.prepareToAnalyze(in: format)
    print("Model ready in \(ms(now() - tPrepare)). Speak; Enter stops.\n")

    let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
    let t0 = now()
    var stoppedAt: Double?
    var lastFinalAt: Double?
    var firstAt: Double?
    var finals: [String] = []
    let collector = Task {
        for try await piece in pieces(of: module) {
            let t = now() - t0
            if firstAt == nil { firstAt = t }
            if piece.final { finals.append(piece.text); lastFinalAt = t }
            let lag = t - piece.end
            print(String(format: "%6.2f s  %@  (audio to %.2f s, lag %@)  %@", t, piece.final ? "final   " : "volatile", piece.end,
                         ms(lag), piece.text))
        }
    }
    try await analyzer.start(inputSequence: stream)
    try microphone.start { buffer in
        if let converted = convert(buffer, with: converter, to: format) { input.yield(AnalyzerInput(buffer: converted)) }
    }
    if let seconds { try await Task.sleep(for: .seconds(seconds)) } else { _ = await waitForEnter().value }
    stoppedAt = now() - t0
    microphone.stop()
    // DictationTranscriber drops the last words when the audio ends right after them (README, finding 3): a short
    // silence after you stop lets it finish them. VC0_PAD=0 turns it off to see the difference.
    let pad = Double(ProcessInfo.processInfo.environment["VC0_PAD"] ?? "") ?? 0.8
    if pad > 0, let quiet = silence(pad, format) { input.yield(AnalyzerInput(buffer: quiet)) }
    input.finish()
    try await analyzer.finalizeAndFinishThroughEndOfInput()
    try await collector.value
    let stop = (lastFinalAt ?? stoppedAt!) - stoppedAt!
    print("\n\(finals.joined().trimmingCharacters(in: .whitespaces))")
    print("\nfirst result \(firstAt.map(ms) ?? "—") after the start; the last final \(ms(max(stop, 0))) after you stopped")
}

// MARK: Main

let command = args.first ?? "help"
args = Array(args.dropFirst())
let engineName = option("--engine") ?? "speech"
guard let engine = Engine(rawValue: engineName) else { fail("--engine is speech or dictation") }
let localeID = option("--locale") ?? "es-ES"
let wordsPath = option("--words")
let sentencesPath = option("--sentences")
let seconds = option("--seconds").flatMap(Double.init)
let withContext = flag("--context")
let redo = flag("--redo")
let words = loadWords(wordsPath)

do {
    switch command {
    case "check": await check()
    case "install": try await install(args.isEmpty ? ["es-ES", "en-US"] : args)
    case "file":
        guard let path = args.first else { fail("file <audio>") }
        try await file(path, engine: engine, localeID: localeID, words: withContext ? words : nil)
    case "score":
        guard let dir = args.first else { fail("score <dir>") }
        try await score(dir, sentencesPath: sentencesPath, words: words)
    case "record":
        guard let dir = args.first else { fail("record <dir>") }
        try await record(dir, sentencesPath: sentencesPath, redo: redo)
    case "synth":
        guard let dir = args.first else { fail("synth <dir>") }
        try synth(dir, sentencesPath: sentencesPath)
    case "mic": try await mic(engine: engine, localeID: localeID, words: withContext ? words : nil, seconds: seconds)
    default:
        print("VoiceProbe check | install [locale…] | record <dir> | synth <dir> | file <audio> | score <dir> | mic   (docs/spikes/vc0/README.md)")
    }
} catch {
    fail("Failed: \(error)")
}
