import AppKit
import Carbon.HIToolbox
import Observation
import PiopioKit
import PiopioTranscript
import SwiftUI


// MARK: Global hotkey (Carbon: works without Accessibility permission)

@MainActor
final class GlobalHotKey {
    static let shared = GlobalHotKey()
    var action: (() -> Void)?
    /// The key let go: holding it dictates in Quick Chat (docs/spec/42 §3).
    var released: (() -> Void)?
    private var hotKey: EventHotKeyRef?
    private var handler: EventHandlerRef?

    func register(keyCode: UInt32, modifiers: UInt32) {
        unregister()
        if handler == nil {
            var specs = [EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed)),
                         EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyReleased))]
            InstallEventHandler(GetApplicationEventTarget(), { _, event, _ in
                let pressed = event.map { GetEventKind($0) == UInt32(kEventHotKeyPressed) } ?? true
                DispatchQueue.main.async { MainActor.assumeIsolated { pressed ? GlobalHotKey.shared.action?() : GlobalHotKey.shared.released?() } }
                return noErr
            }, 2, &specs, nil, &handler)
        }
        let id = EventHotKeyID(signature: OSType(0x5050_4F50), id: 1) // 'PPOP'
        RegisterEventHotKey(keyCode, modifiers, id, GetApplicationEventTarget(), 0, &hotKey)
    }

    func unregister() {
        if let hotKey { UnregisterEventHotKey(hotKey) }
        hotKey = nil
    }
}

/// Quick Chat shortcut choices (Settings › General).
enum QuickChatShortcut: String, CaseIterable, Identifiable {
    case optionSpace, controlSpace, commandShiftSpace, optionCommandSpace, off
    var id: String { rawValue }

    var label: String {
        switch self {
        case .optionSpace: "⌥Space"
        case .controlSpace: "⌃Space"
        case .commandShiftSpace: "⇧⌘Space"
        case .optionCommandSpace: "⌥⌘Space"
        case .off: "Off"
        }
    }

    var carbonModifiers: UInt32? {
        switch self {
        case .optionSpace: UInt32(optionKey)
        case .controlSpace: UInt32(controlKey)
        case .commandShiftSpace: UInt32(cmdKey | shiftKey)
        case .optionCommandSpace: UInt32(optionKey | cmdKey)
        case .off: nil
        }
    }

    static var current: QuickChatShortcut {
        UserDefaults.standard.string(forKey: "quickChatShortcut").flatMap(QuickChatShortcut.init(rawValue:)) ?? .optionSpace
    }
}

// MARK: Panel

/// A floating panel over any app (Spotlight-style): ask, read the answer, open it in the main window.
@MainActor
final class QuickChatController {
    static var shared: QuickChatController?
    static var shortcutLabel: String? { QuickChatShortcut.current == .off ? nil : QuickChatShortcut.current.label }

    private let model: QuickChatModel
    private var panel: NSPanel?

    init(engine: EngineController) {
        model = QuickChatModel(engine: engine)
        model.hide = { [weak self] in self?.hide() }
        Self.shared = self
        GlobalHotKey.shared.action = { [weak self] in self?.pressed() }
        GlobalHotKey.shared.released = { [weak self] in self?.released() }
        model.findTextView = { [weak self] in self?.panel?.firstResponder as? NSTextView }
        applyShortcut()
    }

    private var pressedAt: Date?
    private var holding: Task<Void, Never>?
    private var dictatingByHold = false

    /// The shortcut pressed: Quick Chat opens or closes as before; still held after a moment, it listens (docs/spec/42
    /// §3, holding ⌥Space).
    private func pressed() {
        if panel?.isVisible == true, !dictatingByHold { hide(); return }
        if panel?.isVisible != true { show() }
        pressedAt = Date()
        holding?.cancel()
        guard VoiceSettings.holdQuickChat else { return }
        holding = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled, let self, self.pressedAt != nil, !self.model.dictation.busy else { return }
            self.dictatingByHold = true
            self.model.toggleDictation()
        }
    }

    private func released() {
        pressedAt = nil
        holding?.cancel()
        if dictatingByHold {
            dictatingByHold = false
            model.dictation.stop()
        }
    }

    func applyShortcut() {
        let shortcut = QuickChatShortcut.current
        // Quick Chat belongs to Chat: no global shortcut while Chat is hidden (docs/spec/15).
        if Areas.shared.contains(.chat), let modifiers = shortcut.carbonModifiers { GlobalHotKey.shared.register(keyCode: UInt32(kVK_Space), modifiers: modifiers) } else { GlobalHotKey.shared.unregister() }
    }

    func toggle() {
        if panel?.isVisible == true { hide() } else { show() }
    }

    func show() {
        let panel = self.panel ?? makePanel()
        self.panel = panel
        if let screen = NSScreen.main {
            let frame = panel.frame
            panel.setFrameOrigin(NSPoint(x: screen.visibleFrame.midX - frame.width / 2, y: screen.visibleFrame.maxY - frame.height - screen.visibleFrame.height * 0.18))
        }
        model.prepare()
        panel.makeKeyAndOrderFront(nil)
    }

    func hide() {
        if model.dictation.busy { model.dictation.stop() }
        panel?.orderOut(nil)
    }

    /// Sends a question as if typed in the panel (automation).
    func ask(_ text: String) {
        model.text = text
        model.send()
    }

    private func makePanel() -> NSPanel {
        let panel = QuickPanel(contentRect: NSRect(x: 0, y: 0, width: 620, height: 72), styleMask: [.nonactivatingPanel, .borderless, .fullSizeContentView], backing: .buffered, defer: false)
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.isMovableByWindowBackground = true
        panel.level = .floating
        panel.hidesOnDeactivate = false
        panel.isReleasedWhenClosed = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        let host = NSHostingController(rootView: QuickChatView(model: model))
        host.sizingOptions = [.preferredContentSize]
        host.view.wantsLayer = true
        host.view.layer?.backgroundColor = .clear
        panel.contentViewController = host
        return panel
    }
}

private final class QuickPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override func cancelOperation(_ sender: Any?) { // Esc: stops dictating first, then closes.
        if let shared = QuickChatController.shared, shared.dictating { shared.stopDictating(); return }
        orderOut(nil)
    }
}

extension QuickChatController {
    var dictating: Bool { model.dictation.busy }
    func stopDictating() { model.dictation.stop() }
}

@Observable @MainActor
final class QuickChatModel {
    let engine: EngineController
    private(set) var thread: ThreadModel?
    var text = ""
    /// Shown in the header while the answer is on screen (docs/design 3a).
    var lastQuestion: String?
    /// Why the last message didn't go (it's back in the field), until you type again.
    var problem: String?
    var focusToken = 0
    @ObservationIgnored var hide: (() -> Void)?
    /// Dictation in the panel's field (docs/spec/42 §3). Quick Chat has no project, so only your words and agents.
    let dictation = BoxDictation(conversation: nil)
    @ObservationIgnored var findTextView: (() -> NSTextView?)?

    func toggleDictation() {
        focusToken += 1
        let expected = text
        dictation.toggle(find: { [weak self] in
            guard let view = self?.findTextView?(), view.string == expected || view.string == self?.text else { return nil }
            return view
        }, words: { [engine] in
            (DictationText.vocabulary(words: VoiceSettings.words, agents: engine.agents.map(\.title), people: [], files: [], models: []), [])
        })
    }

    /// Follow-ups within this window continue the same quick thread.
    static let continueWindow: TimeInterval = 10 * 60

    init(engine: EngineController) { self.engine = engine }

    func prepare() {
        focusToken += 1
        if let thread, let last = UserDefaults.standard.object(forKey: "quickChatLastUsed") as? Date, Date().timeIntervalSince(last) > Self.continueWindow,
           thread.state?.status != .running {
            self.thread = nil // start fresh after a while
            lastQuestion = nil
        }
    }

    func send() {
        if dictation.busy {
            dictation.afterFinish = { [weak self] in self?.send() }
            dictation.stop()
            return
        }
        let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !message.isEmpty else { return }
        guard engine.status == .ready else {
            problem = "Piopio is still starting. Your message is still here; press Return again in a moment."
            return
        }
        let previous = lastQuestion
        let dictated = dictation.contributed
        dictation.contributed = false
        text = ""
        lastQuestion = message
        problem = nil
        UserDefaults.standard.set(Date(), forKey: "quickChatLastUsed")
        Task {
            if thread == nil {
                guard let ref = await engine.createThread(model: engine.quickChatModel) else {
                    return giveBack(message, previous, "The chat couldn't start. Your message is back; press Return to try again.")
                }
                let t = ThreadModel(ref: ref, engine: engine, notifies: false, compact: true)
                t.document.bottomInset = 12
                thread = t
                await t.open()
            }
            guard let thread, await thread.send(message, dictated: dictated) else {
                return giveBack(message, previous, "It couldn't be sent. Your message is back; press Return to try again.")
            }
        }
    }

    /// A message that didn't go: back in the field (unless you've typed something since), and the header as it was.
    private func giveBack(_ message: String, _ previous: String?, _ why: String) {
        if text.isEmpty { text = message }
        if lastQuestion == message { lastQuestion = previous }
        problem = why
    }

    var modelName: String {
        let ref = thread?.state?.model ?? engine.quickChatModel
        return engine.model(ref).map(ModelChip.short) ?? ref?.id ?? ""
    }

    func copyAnswer() {
        guard case .assistant(let a)? = thread?.document.lastItem else { return }
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(a.text, forType: .string)
    }

    func newChat() {
        thread?.close()
        thread = nil
        text = ""
        lastQuestion = nil
        focusToken += 1
    }

    func openInMain() {
        guard let ref = thread?.ref else { return }
        hide?()
        WindowOpener.shared.showMain()
        NotificationCenter.default.post(name: .selectThread, object: ref.id)
    }
}

/// docs/design 3a: the question in the header, the answer streaming below, a few actions.
struct QuickChatView: View {
    let model: QuickChatModel
    @FocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                ZStack(alignment: .topLeading) {
                    if model.text.isEmpty, let question = model.lastQuestion {
                        // The question stays in the header; typing asks a follow-up.
                        Text(question).font(.system(size: 15)).foregroundStyle(Color.dsFg).lineLimit(3).allowsHitTesting(false)
                    }
                    TextField(model.lastQuestion == nil && !model.dictation.busy ? "Ask anything…" : "", text: Bindable(model).text, axis: .vertical)
                        .textFieldStyle(.plain)
                        .font(.system(size: 15))
                        .lineLimit(1...6)
                        .focused($focused)
                    .onKeyPress(.return, phases: .down) { press in
                        if press.modifiers.contains(.shift) { return .ignored }
                        model.send()
                        return .handled
                    }
                }
                DictationControl(box: model.dictation, toggle: model.toggleDictation, send: model.send)
                    .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
            }
            .padding(.horizontal, 18)
            .frame(minHeight: 52)
            if let problem = model.problem {
                Text(problem)
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 18).padding(.bottom, 10)
            }
            if let thread = model.thread {
                Rectangle().fill(Color.dsLine).frame(height: 0.5)
                TranscriptView(document: thread.document)
                    .frame(height: 280)
                Rectangle().fill(Color.dsLine).frame(height: 0.5)
                HStack(spacing: 12) {
                    Button("Open in Piopio ⌘O") { model.openInMain() }.keyboardShortcut("o")
                    Button("Copy") { model.copyAnswer() }.keyboardShortcut("c", modifiers: [.command, .shift])
                    Button("New chat") { model.newChat() }.keyboardShortcut("n")
                    Spacer()
                    Text("\(model.modelName) · esc to close").font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                }
                .buttonStyle(.plain)
                .font(.system(size: 12))
                .foregroundStyle(Color.dsFg2)
                .padding(.horizontal, 18)
                .frame(height: 36)
            }
        }
        .frame(width: 620)
        .background(Color.dsCard, in: RoundedRectangle(cornerRadius: DS.Radius.quickChat, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: DS.Radius.quickChat, style: .continuous)
            .strokeBorder(model.dictation.isListening ? Color.dsRed.opacity(0.75) : Color.dsLine, lineWidth: model.dictation.isListening ? 1 : 0.5))
        .clipShape(RoundedRectangle(cornerRadius: DS.Radius.quickChat, style: .continuous))
        .onAppear { focused = true }
        .onChange(of: model.focusToken) { _, _ in focused = true }
        .onChange(of: model.text) { _, text in if !text.isEmpty { model.problem = nil } }
    }
}

// MARK: Main window access (the window may be closed while Quick Chat keeps the app running)

@MainActor
final class WindowOpener {
    static let shared = WindowOpener()
    var openMain: (() -> Void)?
    var openSettings: (() -> Void)?
    var openAbout: (() -> Void)?

    func showMain() {
        openMain?()
        NSApp.activate()
    }
}
