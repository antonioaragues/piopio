import AppKit
import PiopioKit
import SwiftUI

/// Launch's selection and the footer's Start (shared with OnboardingView, which draws the button).
@MainActor @Observable final class OnboardingLaunchState {
    var selected = 0
    var starting = false
    var canStart = false
    var startSelected: (() -> Void)?
}

/// Launch (docs/spec/54 §3.3): three real first runs chosen from what Connect kept, or, with nothing to think with,
/// a way back to Connect. Start opens the main window on the conversation with the prompt already sent.
struct OnboardingLaunch: View {
    let model: OnboardingModel
    let state: OnboardingLaunchState
    let connect: () -> Void
    let done: (SidebarItem?) -> Void
    @State private var error: String?
    @State private var templates: [AgentTemplate] = []

    private var engine: EngineController { model.engine }

    struct Card: Identifiable {
        let id: String
        let place: String
        let title: String
        let line: String
        let chips: [String]
        let start: () async throws -> SidebarItem?
    }

    var body: some View {
        Group {
            if let conversation {
                ready(conversation)
            } else {
                nothing
            }
        }
        .task { templates = await engine.agentTemplates() }
    }

    /// What new conversations run on: what Use these set, or (Set up later) a model already connected.
    private var conversation: ModelRef? {
        if model.applied { return model.conversationModel }
        guard let ref = engine.preferredModel, engine.model(ref) != nil else { return nil }
        return ref
    }

    // MARK: Something to think with

    private func ready(_ conversation: ModelRef) -> some View {
        let cards = cards(conversation)
        return VStack(alignment: .leading, spacing: 24) {
            ChickSays(title: "Let's do something real.", large: true) {
                Text("Pick a first run. It starts a real conversation, and I'll point things out as they happen.")
            }
            HStack(alignment: .top, spacing: 14) {
                ForEach(Array(cards.enumerated()), id: \.element.id) { i, card in
                    Button { state.selected = i } label: { cardView(card, selected: state.selected == i) }
                        .buttonStyle(.plain)
                        .simultaneousGesture(TapGesture(count: 2).onEnded { state.selected = i; start(card) })
                        .accessibilityAddTraits(state.selected == i ? .isSelected : [])
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("Or ask your own, about anything").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                AskBox(engine: engine, item: Binding(get: { .home }, set: { done($0) }), showsWhere: false)
            }
            if let error { Text(error).font(.system(size: 12.5)).foregroundStyle(Color.dsWarn) }
        }
        .onAppear { arm(cards) }
        .onChange(of: state.selected) { _, _ in arm(cards) }
    }

    private func arm(_ cards: [Card]) {
        state.canStart = !cards.isEmpty
        let i = min(state.selected, cards.count - 1)
        state.startSelected = cards.indices.contains(i) ? { start(cards[i]) } : nil
    }

    private func cardView(_ card: Card, selected: Bool) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            Text(card.place).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1)
            Text(card.title).font(.system(size: 17, weight: .semibold)).tracking(-0.2).foregroundStyle(Color.dsFg)
            Text(card.line).font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 6)
            FlowChips(chips: card.chips)
        }
        .padding(16)
        .frame(maxWidth: .infinity, minHeight: 190, alignment: .topLeading)
        .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(selected ? Color.dsInv : Color.dsLine, lineWidth: selected ? 2 : 0.5))
        .contentShape(Rectangle())
    }

    /// 54 §3.3's table: a project gets Explain and Fix, none gets Look at a folder and Make me a small app; the agent
    /// card only with a pi model (agents never run on a coding agent), else Ask anything.
    private func cards(_ conversation: ModelRef) -> [Card] {
        let modelName = model.name(of: conversation)
        let cost = model.cost(of: conversation)
        var out: [Card] = []
        if let project = model.projects.first {
            out.append(Card(id: "explain", place: "In \(project.name) · \(modelName)", title: "Explain this project to me", line: "How it's laid out, how to run it, and what looks fragile. It only reads.", chips: ["Read only", "about 1 min", cost].filter { !$0.isEmpty }) {
                try await session(in: project, mode: .readOnly, plan: false, conversation, prompt: "Explain this project to me: how it's laid out, how to run it, and what looks fragile. Only read; don't change anything.")
            })
            out.append(Card(id: "fix", place: "In \(project.name) · \(modelName)", title: "Find one small thing to fix", line: "It proposes a plan, waits for your OK, and asks before each edit. You'll see the diff.", chips: ["Plan first", "asks before edits", "3–5 min"]) {
                try await session(in: project, mode: .ask, plan: true, conversation, prompt: "Find one small thing worth fixing in this project and propose a plan for it. Wait for my OK before changing anything.")
            })
        } else {
            out.append(Card(id: "folder", place: "A folder you pick · \(modelName)", title: "Look at a folder", line: "Pick any folder and I'll tell you what's in it. It only reads.", chips: ["Read only", "about 1 min", cost].filter { !$0.isEmpty }) {
                let panel = NSOpenPanel()
                panel.canChooseDirectories = true
                panel.canChooseFiles = false
                panel.prompt = "Look at It"
                guard panel.runModal() == .OK, let url = panel.url, let project = await engine.addProject(url, lens: .build) else { return nil }
                return try await session(in: project, mode: .readOnly, plan: false, conversation, prompt: "Tell me what's in this folder: what it's for, how it's organized, and anything worth knowing. Only read; don't change anything.")
            })
            out.append(Card(id: "app", place: "A conversation · \(modelName)", title: "Make me a small app", line: "A tip calculator that splits a bill, made in the conversation and ready to use.", chips: ["no project", "about 2 min", cost].filter { !$0.isEmpty }) {
                try await chat(conversation, prompt: "Make me a small app I can use right here: a tip calculator that splits a bill between friends.")
            })
        }
        if let agentModel = model.agentModel ?? model.piModel, let template = templates.first(where: { $0.id == "daily-briefing" }) {
            out.append(Card(id: "agent", place: "An agent · \(model.name(of: agentModel))", title: "Brief me every morning", line: "What changed in your projects overnight and what's on today. The first one comes right now.", chips: ["every morning", model.cost(of: agentModel), "asks for notifications"].filter { !$0.isEmpty }) {
                let ref = try await engine.createAgent(name: template.name, template: template.id, avatar: template.avatar)
                _ = try? await engine.agentRunNow(ref, trial: true)
                UserDefaults.standard.set("Chat", forKey: "agentTab")
                return .agent(ref.id)
            })
        } else {
            out.append(Card(id: "ask", place: "A conversation · \(modelName)", title: "Ask anything", line: "A question, a draft, an idea. Home's ask box is where every conversation starts.", chips: ["no project", cost].filter { !$0.isEmpty }) { .home })
        }
        return out
    }

    private func start(_ card: Card) {
        guard !state.starting else { return }
        state.starting = true
        error = nil
        Task {
            defer { state.starting = false }
            do {
                if let target = try await card.start() { done(target) }
            } catch {
                self.error = "Couldn't start it: \((error as? EngineError)?.message ?? error.localizedDescription) Nothing was sent."
            }
        }
    }

    /// A Build session in the project, its first message sent.
    private func session(in project: ProjectInfo, mode: ApprovalMode, plan: Bool, _ conversation: ModelRef, prompt: String) async throws -> SidebarItem? {
        let ref = try await engine.createBuildSession(in: project, workOn: .current, mode: mode, model: conversation, planMode: plan)
        let thread = engine.thread(ref)
        await thread.open()
        _ = await thread.send(prompt, attachments: [])
        return .session(ref.id)
    }

    /// A conversation with no project, its first message sent.
    private func chat(_ conversation: ModelRef, prompt: String) async throws -> SidebarItem? {
        guard let ref = await engine.createThread(model: conversation) else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "The engine didn't start the conversation.") }
        let thread = engine.thread(ref)
        await thread.open()
        _ = await thread.send(prompt, attachments: [])
        try? await engine.refreshCatalog()
        return .chat(ref.id)
    }

    // MARK: Nothing to think with

    private var nothing: some View {
        VStack(alignment: .leading, spacing: 24) {
            ChickSays(title: "Choose a model when you're ready.", large: true) {
                Text("Nothing was connected, so there's nothing to run yet. Connect one now, or look around first; Home will remind you.")
            }
            HStack(spacing: 12) {
                Button("Connect a model", action: connect).buttonStyle(PillStyle(kind: .primary))
                Button("Look around first") { done(.home) }.buttonStyle(PillStyle())
            }
            .padding(.leading, chickIndent)
        }
        .onAppear { state.canStart = false; state.startSelected = nil }
    }
}

/// A card's chips, wrapping when they don't fit.
private struct FlowChips: View {
    let chips: [String]
    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 6) { ForEach(chips, id: \.self, content: chip) }
            VStack(alignment: .leading, spacing: 6) { ForEach(chips, id: \.self, content: chip) }
        }
    }

    private func chip(_ text: String) -> some View {
        Text(text).font(.system(size: 11.5)).foregroundStyle(Color.dsFg2)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(Color.dsChip, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }
}
