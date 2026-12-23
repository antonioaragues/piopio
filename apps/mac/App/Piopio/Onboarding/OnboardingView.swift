import PiopioKit
import SwiftUI

/// First run, El nido (docs/spec/54, docs/design/onboarding): seven steps that say what Piopio is, ask what you'd like a
/// hand with, reuse the plans, folders, tools and notes already on this Mac, and end in a first conversation. What you bring
/// falls into Piopio's nest, on the right. Fills the window. Settings › General › Run setup again opens it at the
/// plans (OB7).
struct OnboardingView: View {
    enum Step: Int, CaseIterable {
        case hello, how, want, plans, work, know, start

        /// The time of day in the nest: it dawns on hello and it's day once you start.
        var hour: Int { rawValue }
        var name: String {
            switch self {
            case .hello: "Hello"
            case .how: "How it works"
            case .want: "What you’d like a hand with"
            case .plans: "What Piopio thinks with"
            case .work: "What you’re working on"
            case .know: "What other assistants know about you"
            case .start: "Where to start"
            }
        }
    }

    let engine: EngineController
    var startAt: Step = .hello
    /// Where to go after it (nil: stay where you were).
    let done: (SidebarItem?) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var step: Step = .hello
    @State private var how = 0
    @State private var model: OnboardingModel?
    @State private var start = OnboardingStartState()
    @State private var chick = Piopio(mood: .afternoon)

    var body: some View {
        GeometryReader { geo in
            let stage = max(300, geo.size.width * 0.475)
            HStack(spacing: 0) {
                if let model { left(model, width: geo.size.width - stage) } else { Color.clear }
                NestStage(scene: scene, chick: chick).frame(width: stage)
            }
        }
        .coordinateSpace(.named(HomeView.space))
        .onContinuousHover(coordinateSpace: .named(HomeView.space)) { phase in
            if case .active(let point) = phase { chick.pointer(point) } else { chick.pointer(nil) }
        }
        .frame(minWidth: 760, minHeight: 480)
        .background(Color.dsWin)
        .onAppear(perform: open)
        .onDisappear { model?.stop() }
        .onChange(of: gear) { _, gear in chick.put(on: gear) }
        .onChange(of: engine.providers) { _, _ in model?.checkNew() }
        .onChange(of: model?.answeringCount ?? 0) { old, new in
            // Something new can answer: back to the list, with it in.
            guard new > old, let model, model.addingAnother || model.waiting else { return }
            model.addingAnother = false
            model.waiting = false
            chick.hop()
        }
        .sheet(isPresented: Binding(get: { engine.login != nil }, set: { if !$0 { Task { await engine.cancelLogin() } } })) {
            if let login = engine.login { ProviderSignInSheet(engine: engine, login: login) }
        }
    }

    private func open() {
        let model = OnboardingModel(engine: engine)
        self.model = model
        step = startAt
        if DebugAutomation.enabled {
            // Captures: PIOPIO_DEMO_WELCOME_STEP=hello|how|want|plans|work|know|start opens a step; PIOPIO_DEMO_WELCOME_PICK is
            // what's chosen on it (how: 0–2, want: "0,3", plans without any: 0–3, know: 1 asks them).
            let env = ProcessInfo.processInfo.environment
            if let raw = env["PIOPIO_DEMO_WELCOME_STEP"], let s = Step.allCases.first(where: { "\($0)" == raw }) { step = s }
            // PIOPIO_DEMO_WELCOME_ANSWER: what's pasted from Claude on know.
            model.answer = env["PIOPIO_DEMO_WELCOME_ANSWER"] ?? ""
            let picks = (env["PIOPIO_DEMO_WELCOME_PICK"] ?? "").split(separator: ",").compactMap { Int($0) }
            if let first = picks.first {
                how = first
                if step == .know, first == 1 { model.asking = true }
                model.way = OnboardingModel.Way(rawValue: first) ?? .chatgpt
                for pick in picks where OnboardingWant.allCases.indices.contains(pick) { model.toggle(OnboardingWant.allCases[pick]) }
            }
        }
        Task { await model.scan() }
        if step == .know { Task { await model.loadNotes() } }
    }

    // MARK: The nest

    private var gear: PiopioGear? {
        guard step.rawValue >= Step.want.rawValue else { return nil }
        return switch model?.lastWant {
        case .software?: .headphones
        case .paperwork?: .glasses
        case .writing?: .beret
        case .watching?: .hat
        case nil: nil
        }
    }

    private var scene: NestScene {
        var scene = NestScene(hour: step.hour, inEgg: step == .hello)
        scene.how = step == .how ? how : nil
        guard let model else { return scene }
        if step.rawValue >= Step.plans.rawValue {
            let on = model.choices.count + model.localOn.count
            scene.plan = on > 0
            scene.secondPlan = on > 1
        }
        if step.rawValue >= Step.work.rawValue {
            scene.folder = step == .work ? model.folders.contains { model.ticked.contains($0.id) } : !model.projects.isEmpty
            scene.tool = model.tools.contains { model.tickedTools.contains($0.id) }
        }
        if step == .know { scene.note = !model.asksThem && !model.keptFacts.isEmpty }
        if step == .start { scene.note = !model.remembered.isEmpty }
        scene.says = switch step {
        case .want: model.lastWant?.says
        case .plans: model.showsWays && !model.foundAny ? "Plenty of room in here." : nil
        case .know: model.lookedForNotes && model.asksThem ? "I’m all ears." : nil
        case .start: "Pío!"
        default: nil
        }
        return scene
    }

    // MARK: The step

    private func left(_ model: OnboardingModel, width: CGFloat) -> some View {
        let inset: CGFloat = width < 520 ? 32 : 56
        return VStack(spacing: 0) {
            GeometryReader { pane in
                ScrollView {
                    page(model)
                        .environment(\.nestNarrow, width < 520)
                        .id(step)
                        .transition(reduceMotion ? .opacity : .asymmetric(insertion: .offset(y: 10).combined(with: .opacity), removal: .identity))
                        .frame(maxWidth: 500, alignment: .leading)
                        .padding(.horizontal, inset)
                        // Clear of the window's buttons.
                        .padding(.top, 44).padding(.bottom, 24)
                        .frame(maxWidth: .infinity, minHeight: pane.size.height)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
            footer(model)
                .frame(maxWidth: 500)
                .padding(.horizontal, inset)
                .padding(.bottom, 26).padding(.top, 10)
        }
        .frame(width: width)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("\(step.name), step \(step.rawValue + 1) of \(Step.allCases.count)")
    }

    @ViewBuilder private func page(_ model: OnboardingModel) -> some View {
        switch step {
        case .hello: OnboardingHello()
        case .how: OnboardingHow(index: $how)
        case .want: OnboardingWants(model: model)
        case .plans: OnboardingPlans(model: model)
        case .work: OnboardingWork(model: model) { go(.know) }
        case .know: OnboardingKnow(model: model)
        case .start: OnboardingFirst(model: model, state: start, done: done)
        }
    }

    private func footer(_ model: OnboardingModel) -> some View {
        let busy = model.saving || model.reading || start.starting
        return HStack(spacing: 14) {
            if let title = title(model) {
                Button { next(model) } label: {
                    HStack(spacing: 7) {
                        if busy { ProgressView().controlSize(.mini) }
                        Text(title)
                    }
                }
                .buttonStyle(NestButtonStyle())
                .keyboardShortcut(.defaultAction)
                .disabled(busy || (step == .start && model.conversation != nil && !start.canStart) || (step == .know && model.asksThem && !model.hasAnswer))
            }
            if step.rawValue > startAt.rawValue || model.addingAnother {
                Button("Back") { back(model) }.buttonStyle(NestLinkStyle()).disabled(busy)
            }
            Spacer(minLength: 8)
            Button(skipTitle) { skip(model) }.buttonStyle(NestLinkStyle(size: 14)).disabled(busy)
        }
    }

    /// The black button's words; nil when the step has nothing to go on with yet.
    private func title(_ model: OnboardingModel) -> String? {
        switch step {
        case .hello: "Nice to meet you"
        case .how: "Got it"
        case .want: "Next"
        case .plans:
            if model.lookingFirst { nil }
            else if model.showsWays { wayTitle(model) }
            else { model.saving ? "Saving…" : model.canContinue ? "Think with these" : "Choose later" }
        case .work:
            if OnboardingWork.isEmpty(model) { "Choose a Folder…" }
            else { model.saving ? "Saving…" : model.tickedCount > 0 ? "Bring these" : "Choose later" }
        case .know:
            if !model.lookedForNotes { nil }
            else if model.asksThem { model.reading ? "Reading…" : "Read It" }
            else { model.saving ? "Saving…" : model.keptCount > 0 ? "Remember \(model.keptCount)" : "Start Fresh" }
        case .start: model.conversation == nil ? "Choose One" : start.starting ? "Starting…" : "Start"
        }
    }

    private func wayTitle(_ model: OnboardingModel) -> String {
        switch model.way {
        case .chatgpt: "Sign in with ChatGPT"
        case .claude: model.claude?.status == .needsAttention ? "Copy the Sign-in Command" : "Copy the Install Command"
        case .openrouter: "Get a Key"
        case .local: "Get Ollama"
        }
    }

    private var skipTitle: String {
        // Run setup again: you know the way, so one click leaves.
        if startAt == .plans { return "Close" }
        return switch step {
        case .hello, .how, .want: "Skip the introduction"
        case .plans, .work, .know: "Not now"
        case .start: "Just look around"
        }
    }

    private func next(_ model: OnboardingModel) {
        switch step {
        case .hello: go(.how)
        case .how: go(.want)
        case .want: go(.plans)
        case .plans:
            if model.showsWays { take(model) }
            else if model.canContinue {
                Task {
                    await model.applyPlans()
                    if model.error == nil { go(.work) }
                }
            } else {
                model.skipPlans()
                go(.work)
            }
        case .work:
            if OnboardingWork.isEmpty(model) { OnboardingWork.choose(model) }
            else { Task { if await model.applyWork() { go(.know) } } }
        case .know:
            if model.asksThem { Task { await model.readAnswer() } }
            else { Task { if await model.applyKnow() { go(.start) } } }
        case .start:
            if model.conversation == nil { go(.plans) } else { start.go?() }
        }
    }

    /// What the chosen way does. Piopio keeps looking while you install something elsewhere.
    private func take(_ model: OnboardingModel) {
        switch model.way {
        case .chatgpt:
            guard let chatgpt = engine.providers.first(where: { $0.id == "openai" }) else { return }
            Task { await engine.connect(chatgpt, method: .oauth) }
        case .claude:
            guard let agent = model.claude?.agent else { return }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(model.claude?.status == .needsAttention ? agent.signIn : agent.install, forType: .string)
            model.waiting = true
        case .openrouter: NSWorkspace.shared.open(URL(string: "https://openrouter.ai/keys")!)
        case .local:
            NSWorkspace.shared.open(URL(string: "https://ollama.com/download")!)
            model.waiting = true
        }
    }

    private func back(_ model: OnboardingModel) {
        model.error = nil
        if step == .plans, model.addingAnother { model.addingAnother = false; return }
        if step == .know, model.asking, !model.facts.isEmpty { model.asking = false; return }
        go(Step(rawValue: step.rawValue - 1)!)
    }

    private func skip(_ model: OnboardingModel) {
        model.error = nil
        if startAt == .plans { done(nil); return }
        switch step {
        case .hello, .how, .want: go(.plans)
        case .plans:
            if model.addingAnother { model.addingAnother = false; return }
            model.skipPlans()
            go(.work)
        case .work: go(.know)
        case .know:
            if model.asking, !model.facts.isEmpty { model.asking = false; return }
            go(.start)
        case .start: done(.home)
        }
    }

    private func go(_ s: Step) {
        if s == .know, let model { Task { await model.loadNotes() } }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.4)) { step = s }
        chick.hop()
        AccessibilityNotification.ScreenChanged().post()
    }
}
