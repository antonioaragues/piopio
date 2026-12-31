import AppKit
import AVFoundation
import Observation
import PiopioKit
import SwiftUI

extension Notification.Name {
    /// Edit › Dictate (⌥⌘D): starts or stops dictation in the box you're in (docs/spec/42 §3).
    static let dictate = Notification.Name("piopio.dictate")
}

/// One box's dictation (docs/spec/42 §3, docs/design/voice A): hearing, the words in its text view, Tidy after. One box
/// listens at a time in the whole app; starting in another stops this one.
@MainActor @Observable
final class BoxDictation {
    static weak var active: BoxDictation?
    /// The box ⌥⌘D goes to when no box has the keyboard: the last one that had it.
    static weak var lastFocused: BoxDictation?

    enum Note: Equatable { case tidied, failed(String) }

    let dictation = Dictation()
    /// The conversation, for the language kept per conversation; nil in Quick Chat.
    let conversation: String?
    private(set) var tidying = false
    private(set) var note: Note?
    var showIntro = false
    var showDenied = false
    private(set) var language: String
    /// Run once the words are in the box and tidied: a send asked for while listening (↩, Send when I let go).
    var afterFinish: (() -> Void)?
    /// Words were dictated into the box since it was last empty: the message, once sent, gets its microphone.
    var contributed = false

    private var bridge: TextViewDictation?
    private var files: [String] = []
    private var words: [String] = []
    private var pendingStart: (() -> NSTextView?)?
    private var find: (() -> NSTextView?)?
    private var noteTask: Task<Void, Never>?
    private var restartIn: String?

    init(conversation: String?) {
        self.conversation = conversation
        language = VoiceSettings.language(for: conversation)
    }

    var isListening: Bool { dictation.phase == .listening }
    /// Listening, getting ready, finishing or tidying: the box shouldn't send yet.
    var busy: Bool { dictation.isActive || tidying }

    /// Click, ⌥⌘D: starts in the text view `find` returns, or stops.
    func toggle(find: @escaping () -> NSTextView?, words: @escaping () -> (words: [String], files: [String])) {
        if busy { stop(); return }
        start(find: find, words: words)
    }

    func start(find: @escaping () -> NSTextView?, words: @escaping () -> (words: [String], files: [String])) {
        guard !busy else { return }
        if !VoiceSettings.introSeen && !DebugAutomation.demoDictation {
            pendingStart = find
            let w = words()
            self.words = w.words; files = w.files
            showIntro = true
            return
        }
        let status = Dictation.microphoneStatus
        if (status == .denied || status == .restricted) && !DebugAutomation.demoDictation {
            showDenied = true
            return
        }
        let w = words()
        self.words = w.words; files = w.files
        begin(find)
    }

    /// The intro's Continue.
    func continueAfterIntro() {
        VoiceSettings.introSeen = true
        showIntro = false
        if let find = pendingStart { pendingStart = nil; begin(find) }
    }

    func stop() {
        if tidying { return }
        if case .preparing = dictation.phase {
            // Still getting ready: nothing was heard, so there's nothing to finish.
            dictation.cancel()
            bridge?.finish()
            finishUp()
            return
        }
        Task { await dictation.stop() }
    }

    /// The language menu: kept for this conversation; while listening, it goes on in the new language.
    func setLanguage(_ id: String) {
        language = id
        VoiceSettings.setLanguage(id, for: conversation)
        if dictation.isActive { restartIn = id; stop() }
    }

    private func begin(_ find: @escaping () -> NSTextView?) {
        if let other = Self.active, other !== self { other.stop() }
        // The box takes the keyboard first (a click on the microphone doesn't move it), then its text view is found.
        self.find = find
        DispatchQueue.main.async { [self] in
            guard let view = find() else { return }
            Self.active = self
            note = nil
            let bridge = TextViewDictation(view)
            self.bridge = bridge
            dictation.onText = { finals, volatile in bridge.update(finals: finals, volatile: volatile) }
            Task { await dictation.start(language: language, words: words) { [weak self] finals, failure in self?.ended(finals, failure) } }
        }
    }

    private func ended(_ finals: String, _ failure: Dictation.Failure?) {
        bridge?.finish()
        if DebugAutomation.demoDictation { FileHandle.standardError.write(Data("dictation heard: \(finals)\(failure.map { " (\($0.message))" } ?? "")\n".utf8)) }
        if failure == .microphoneDenied { showDenied = true }
        else if let failure { show(.failed(failure.message)) }
        if restartIn != nil {
            // The language changed while listening: what was heard stays as heard, and it goes on in the new one.
            restartIn = nil
            bridge = nil
            if failure == nil, let find { begin(find); return }
        }
        guard failure == nil, !finals.isEmpty, let bridge else { finishUp(); return }
        contributed = true
        tidying = true
        let files = files
        Task {
            // Spoken file names first (only files the project has), then Tidy on that; one step to undo.
            let joined = DictationText.joinSpokenFiles(finals, files: files)
            let tidied = await Tidy.run(joined)
            if bridge.replaceDictated(with: tidied ?? joined), tidied != nil { show(.tidied) }
            if DebugAutomation.demoDictation { FileHandle.standardError.write(Data("dictation in the box: \(tidied ?? joined)\(tidied == nil ? " (not tidied)" : "")\n".utf8)) }
            tidying = false
            finishUp()
        }
    }

    private func finishUp() {
        bridge = nil
        if Self.active === self { Self.active = nil }
        let then = afterFinish
        afterFinish = nil
        then?()
    }

    private func show(_ note: Note) {
        self.note = note
        noteTask?.cancel()
        noteTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(note == .tidied ? 5 : 8))
            if !Task.isCancelled { self?.note = nil }
        }
    }

    /// Typing after Tidy: its hint has said what it had to.
    func clearNote() { if note == .tidied { note = nil } }
}

extension DebugAutomation {
    /// A demo file stands in for the microphone (PIOPIO_DEMO_DICTATION_FILE): no intro, no permission.
    static var demoDictation: Bool { enabled && ProcessInfo.processInfo.environment["PIOPIO_DEMO_DICTATION_FILE"] != nil }
}

/// The microphone left of Send, and what it becomes while it listens (docs/design/voice, option A): the level, the
/// time, the language and Stop in a capsule; getting a language ready; tidying. Click toggles; held for half a
/// second it's push to talk, and letting go stops (or sends, with Send when I let go).
struct DictationControl: View {
    let box: BoxDictation
    /// Starts or stops, from a click or ⌥⌘D.
    let toggle: () -> Void
    /// A send for after the words are in (Send when I let go).
    let send: () -> Void
    @State private var pressedAt: Date?
    @State private var startedByPress = false

    var body: some View {
        HStack(spacing: 6) {
            switch box.dictation.phase {
            case .listening, .finishing: listening
            case .preparing(let share): preparing(share)
            case .idle: if box.tidying { tidyingLabel }
            }
            trailing
        }
        .padding(.leading, capsuleShown ? 10 : 0)
        .padding(.trailing, capsuleShown ? 3 : 0)
        .frame(height: 28)
        .background(capsuleShown ? capsuleTint : .clear, in: Capsule())
        .animation(.smooth(duration: 0.18), value: capsuleShown)
    }

    private var capsuleShown: Bool { box.dictation.phase != .idle || box.tidying }
    private var hearing: Bool { box.dictation.phase == .listening || box.dictation.phase == .finishing }
    private var capsuleTint: Color { hearing ? Color.dsRed.opacity(0.1) : Color.dsChip }

    private var listening: some View {
        HStack(spacing: 7) {
            LevelMeter(level: box.dictation.level).foregroundStyle(Color.dsRed)
            TimelineView(.periodic(from: box.dictation.startedAt, by: 1)) { context in
                Text(Self.elapsed(context.date.timeIntervalSince(box.dictation.startedAt)))
                    .font(.system(size: 12).monospacedDigit()).foregroundStyle(Color.dsRed)
            }
            languageMenu
        }
    }

    private func preparing(_ share: Double?) -> some View {
        HStack(spacing: 6) {
            ProgressRing(share: share).frame(width: 13, height: 13)
            Text(share.map { "\(DictationText.shortName(box.language)) · \(Int($0 * 100)) %" } ?? DictationText.shortName(box.language))
                .font(.system(size: 12).monospacedDigit()).foregroundStyle(Color.dsFg2)
        }
        .help("Getting \(VoiceSettings.name(box.language)) ready for dictation…")
    }

    private var tidyingLabel: some View {
        HStack(spacing: 6) {
            ProgressView().controlSize(.mini)
            Text("Tidying").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
        }
        .padding(.trailing, 6)
    }

    private var languageMenu: some View {
        Menu {
            ForEach(VoiceSettings.languages, id: \.self) { id in
                Toggle(VoiceSettings.name(id), isOn: Binding(get: { box.language == id }, set: { if $0 { box.setLanguage(id) } }))
            }
            Divider()
            Button("Voice Settings…") { openSettings(.voice) }
        } label: {
            Text(DictationText.shortName(box.language))
                .font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.dsFg2)
                .padding(.horizontal, 6).padding(.vertical, 1)
                .background(Color.dsCard, in: Capsule())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        .help("Language: \(VoiceSettings.name(box.language)), kept for this conversation")
    }

    /// The microphone, and Stop in the same place while it listens: one view, so a press that started dictation can
    /// end it when it's let go.
    private var trailing: some View {
        ZStack {
            if hearing {
                Circle().fill(Color.dsRed).frame(width: 22, height: 22)
                RoundedRectangle(cornerRadius: 2).fill(.white).frame(width: 8, height: 8)
            } else if capsuleShown {
                Image(systemName: "xmark").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3)
                    .frame(width: 22, height: 22)
                    .opacity(box.tidying ? 0 : 1)
            } else {
                Image(systemName: "mic").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            }
        }
        .frame(width: capsuleShown ? 22 : 28, height: capsuleShown ? 22 : 28)
        .contentShape(Rectangle())
        .gesture(DragGesture(minimumDistance: 0)
            .onChanged { _ in
                guard pressedAt == nil else { return }
                pressedAt = Date()
                startedByPress = !box.busy
                toggle()
            }
            .onEnded { _ in
                let held = pressedAt.map { Date().timeIntervalSince($0) } ?? 0
                pressedAt = nil
                // Held: push to talk. Letting go stops, and sends if that's the setting.
                if startedByPress, held >= 0.5, box.dictation.isActive {
                    if VoiceSettings.sendOnRelease { box.afterFinish = send }
                    box.stop()
                }
                startedByPress = false
            })
        .help(hearing ? (pressedAt != nil && startedByPress ? "Let go to stop" : "Stop (⌥⌘D or esc)") : capsuleShown ? "Cancel" : "Dictate (⌥⌘D) · hold to talk")
        .accessibilityElement()
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(hearing ? "Stop dictation" : "Dictate")
        .accessibilityAction { toggle() }
        .popover(isPresented: Bindable(box).showIntro, arrowEdge: .top) { intro }
        .popover(isPresented: Bindable(box).showDenied, arrowEdge: .top) { denied }
    }

    private var intro: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Dictate to Piopio").font(.system(size: 13, weight: .semibold))
            Text("macOS will ask for the microphone. Piopio listens only while the red capsule shows, hears you on this Mac and doesn't keep the audio.")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            HStack {
                Button("Continue") { box.continueAfterIntro() }.keyboardShortcut(.defaultAction)
                Button("Not Now") { box.showIntro = false }
            }
        }
        .padding(14).frame(width: 280)
    }

    private var denied: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Piopio can't hear you").font(.system(size: 13, weight: .semibold))
            Text("The microphone is off for Piopio in System Settings › Privacy & Security › Microphone.")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            Button("Open System Settings") {
                box.showDenied = false
                if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") { NSWorkspace.shared.open(url) }
            }
            .keyboardShortcut(.defaultAction)
        }
        .padding(14).frame(width: 280)
    }

    static func elapsed(_ seconds: TimeInterval) -> String {
        let s = max(0, Int(seconds))
        return "\(s / 60):" + String(format: "%02d", s % 60)
    }
}

/// What dictation has to say in the box's bottom row: "Tidied · ⌘Z for the words as heard", or why it stopped.
struct DictationNote: View {
    let box: BoxDictation

    var body: some View {
        switch box.note {
        case .tidied:
            HStack(spacing: 4) {
                Text("Tidied ·")
                Text("⌘Z").padding(.horizontal, 4).overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(Color.dsLine, lineWidth: 0.5))
                Text("for the words as heard")
            }
            .font(.system(size: 11.5)).foregroundStyle(Color.dsFg3).lineLimit(1)
        case .failed(let message):
            Text(message).font(.system(size: 11.5)).foregroundStyle(Color.dsRed).lineLimit(1).truncationMode(.tail).help(message)
        case nil:
            EmptyView()
        }
    }
}

/// Five bars that follow the microphone's level.
private struct LevelMeter: View {
    let level: Float
    private static let shape: [CGFloat] = [0.5, 0.85, 0.65, 1, 0.55]

    var body: some View {
        HStack(spacing: 2) {
            ForEach(Self.shape.indices, id: \.self) { i in
                Capsule().frame(width: 2.5, height: max(3, 14 * Self.shape[i] * CGFloat(min(1, level * 1.4))))
            }
        }
        .frame(height: 14)
        .animation(.linear(duration: 0.08), value: level)
        .accessibilityHidden(true)
    }
}

/// A ring that fills as a language downloads; spins while the share isn't known.
private struct ProgressRing: View {
    let share: Double?

    var body: some View {
        ZStack {
            Circle().stroke(Color.dsTrack, lineWidth: 2)
            if let share {
                Circle().trim(from: 0, to: share).stroke(Color.dsFg2, style: StrokeStyle(lineWidth: 2, lineCap: .round)).rotationEffect(.degrees(-90))
            } else {
                ProgressView().controlSize(.mini)
            }
        }
    }
}
