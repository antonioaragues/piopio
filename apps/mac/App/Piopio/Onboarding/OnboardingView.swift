import PiopioKit
import SwiftUI

/// First run (docs/spec/54): Meet says what Piopio does while it looks around this Mac, Connect shows what it found
/// (each model checked with a real reply) behind one button, Launch offers three real first runs. Fills the window;
/// Skip to Piopio is on every step. Settings › General › Run setup again opens it at Connect (OB7).
struct OnboardingView: View {
    enum Step: Int, CaseIterable {
        case meet, connect, launch
        var label: String {
            switch self {
            case .meet: "Meet"
            case .connect: "Connect"
            case .launch: "Launch"
            }
        }
    }

    let engine: EngineController
    var startAt: Step = .meet
    /// Where to go after it (nil: stay where you were).
    let done: (SidebarItem?) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var step: Step = .meet
    @State private var forward = true
    @State private var model: OnboardingModel?
    @State private var launch = OnboardingLaunchState()

    var body: some View {
        VStack(spacing: 0) {
            progress.padding(.top, 30)
            ScrollView {
                if let model {
                    page(model)
                        .id(step)
                        .transition(reduceMotion ? .opacity : .asymmetric(insertion: .offset(x: forward ? 28 : -28).combined(with: .opacity), removal: .opacity))
                        .frame(maxWidth: 940, alignment: .leading)
                        .padding(.horizontal, 36)
                        .padding(.top, 34)
                        .padding(.bottom, 28)
                        .frame(maxWidth: .infinity)
                }
            }
            .scrollBounceBehavior(.basedOnSize)
            if let model { footer(model) }
        }
        .frame(minWidth: 780, minHeight: 600)
        .background(Color.dsWin)
        .onAppear {
            let model = OnboardingModel(engine: engine)
            self.model = model
            step = startAt
            // PIOPIO_DEMO_WELCOME_STEP=meet|connect|launch opens a step (captures).
            if let raw = ProcessInfo.processInfo.environment["PIOPIO_DEMO_WELCOME_STEP"], let s = Step.allCases.first(where: { "\($0)" == raw }) { step = s }
            Task { await model.scan() }
        }
        .onDisappear { model?.stop() }
    }

    @ViewBuilder private func page(_ model: OnboardingModel) -> some View {
        switch step {
        case .meet: MeetStep()
        case .connect: OnboardingConnect(model: model)
        case .launch: OnboardingLaunch(model: model, state: launch, connect: { go(.connect) }, done: done)
        }
    }

    // MARK: Chrome

    /// Three short bars with the step names under them; done and current ones are dark.
    private var progress: some View {
        HStack(spacing: 6) {
            ForEach(Step.allCases, id: \.self) { s in
                VStack(spacing: 6) {
                    Capsule().fill(s.rawValue <= step.rawValue ? Color.dsInv : Color.dsChip).frame(width: 64, height: 4)
                    Text(s.label).font(.system(size: 11, weight: s == step ? .semibold : .regular)).foregroundStyle(s == step ? Color.dsFg : Color.dsFg3)
                }
            }
        }
        .animation(.easeOut(duration: 0.25), value: step)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Step \(step.rawValue + 1) of 3, \(step.label)")
    }

    private func footer(_ model: OnboardingModel) -> some View {
        VStack(spacing: 0) {
            Rectangle().fill(Color.dsLine).frame(height: 0.5)
            HStack(spacing: 10) {
                Button("Skip to Piopio") { done(nil) }.buttonStyle(.plain).foregroundStyle(Color.dsFg2)
                Spacer()
                if let note = note(model) { Text(note).foregroundStyle(Color.dsFg3).lineLimit(1) }
                if step != .meet, step.rawValue > startAt.rawValue || step == .launch {
                    Button("Back") { go(Step(rawValue: step.rawValue - 1)!) }.buttonStyle(PillStyle())
                }
                Button(action: { next(model) }) {
                    HStack(spacing: 6) {
                        if model.saving || launch.starting { ProgressView().controlSize(.mini) }
                        Text(title(model))
                    }
                }
                .buttonStyle(PillStyle(kind: .primary))
                .keyboardShortcut(.defaultAction)
                .disabled(model.saving || launch.starting || (step == .launch && !launch.canStart))
            }
            .font(.system(size: 12.5))
            .padding(.horizontal, 24)
            .frame(height: 60)
        }
    }

    private func note(_ model: OnboardingModel) -> String? {
        guard step == .meet else { return nil }
        if model.scanning { return "I'm already looking around your Mac…" }
        return model.foundCount == 0 ? "Nothing found yet; we'll connect something next" : "Found \(model.foundCount) thing\(model.foundCount == 1 ? "" : "s") to use"
    }

    private func title(_ model: OnboardingModel) -> String {
        switch step {
        case .meet: "Continue"
        case .connect: model.saving ? "Saving…" : model.canContinue ? "Use these" : "Set up later"
        case .launch: launch.starting ? "Starting…" : launch.canStart ? "Start" : "Go to Home"
        }
    }

    private func next(_ model: OnboardingModel) {
        switch step {
        case .meet: go(.connect)
        case .connect:
            if model.canContinue {
                Task {
                    await model.apply()
                    go(.launch)
                }
            } else {
                model.skipConnect()
                go(.launch)
            }
        case .launch:
            if launch.canStart { launch.startSelected?() } else { done(.home) }
        }
    }

    private func go(_ s: Step) {
        forward = s.rawValue > step.rawValue
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.25)) { step = s }
    }
}

/// Meet (54 §3.1), plain until OB-2 draws its four tiles.
private struct MeetStep: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 26) {
            ChickSays(title: "AI that works with you, at home on your Mac.", large: true) {
                Text("Piopio is conversations, your projects, agents that keep going while you're away, and automations that run when something happens. No account: your keys go to your Keychain, you approve what changes, and every step and cent is shown.")
            }
            VStack(alignment: .leading, spacing: 10) {
                line("bubble.left", "Conversations", "Ask anything, attach anything; answers can come back as charts, documents or small apps.")
                line("folder", "Projects", "A folder on your Mac. Piopio, or your own Claude Code or Codex, reads, plans and edits, and asks first.")
                line("bird", "Agents", "Assistants with memory and schedules, in Piopio or your messaging apps.")
                line("clock.arrow.circlepath", "Automations", "When this happens, do that: on a schedule, a file, a pull request, an email.")
            }
            .padding(.leading, chickIndent)
        }
    }

    private func line(_ icon: String, _ title: String, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Image(systemName: icon).font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 18)
            Text(title).font(.system(size: 14, weight: .semibold)).frame(width: 110, alignment: .leading)
            Text(text).font(.system(size: 13.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// Where the chick's text starts: content under a message lines up with it.
let chickIndent: CGFloat = 64

/// One message from the chick: its avatar on the left, a title and text beside it.
struct ChickSays<Content: View>: View {
    let title: String
    var large = false
    @ViewBuilder var content: Content

    var body: some View {
        HStack(alignment: .top, spacing: 16) {
            Chick(size: 48, ring: 4)
            VStack(alignment: .leading, spacing: 8) {
                Text(title).font(.system(size: large ? 26 : 22, weight: .bold)).tracking(large ? -0.5 : -0.3)
                content
                    .font(.system(size: 15)).lineSpacing(15 * 0.55 - 4).foregroundStyle(Color.dsFg2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.top, large ? 6 : 10)
        }
    }
}
