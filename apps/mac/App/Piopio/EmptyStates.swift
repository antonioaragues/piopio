import PiopioKit
import PiopioTranscript
import SwiftUI

/// No agents yet (docs/design/sections): who to hatch first. Three to meet, each hatched in one click, or one of your
/// own from scratch.
struct AgentsFirstRun: View {
    let engine: EngineController
    @Binding var item: SidebarItem
    @State private var templates: [AgentTemplate] = []
    @State private var creating: String?
    @State private var error: String?

    var body: some View {
        AskPage {
            AskTitle("Who shall we hatch first?")
            HStack(alignment: .top, spacing: 14) {
                ForEach(featured) { t in
                    AgentTemplateCard(template: t, creating: creating == t.id) { hatch(t) }
                }
            }
            .frame(minHeight: 212, alignment: .top)
            .disabled(creating != nil)
            StartError(text: error).padding(.top, error == nil ? 0 : 12)
            HStack(spacing: 4) {
                Text("They remember what you teach them. Someone else in mind?")
                TextLink("Start from scratch", help: "New agent (⌥⌘N)") { NotificationCenter.default.post(name: .newAgent, object: nil) }
            }
            .askFoot()
            // Where an agent ends and an automation begins (docs/design/new-and-agents, Choosing).
            AskCrossLink("Only want something every Friday? An automation is enough.", link: "Make an automation", help: "New automation") {
                NewAutomationRequest.open()
            }
        }
        .background(Color.dsWin)
        .task { templates = await engine.agentTemplates() }
    }

    /// A briefing, a coach and a watcher first (docs/design v2, 11c).
    private var featured: [AgentTemplate] {
        let order = ["daily-briefing", "habit-coach", "research-watcher"]
        return Array(templates.sorted { (order.firstIndex(of: $0.id) ?? 9) < (order.firstIndex(of: $1.id) ?? 9) }.prefix(3))
    }

    private func hatch(_ t: AgentTemplate) {
        creating = t.id
        error = nil
        Task {
            do {
                let ref = try await engine.createAgent(name: t.name, template: t.id, avatar: t.avatar)
                item = .agent(ref.id)
            } catch {
                self.error = error.localizedDescription
            }
            creating = nil
        }
    }
}

/// Someone to hatch: their face, what they do, and when they write.
private struct AgentTemplateCard: View {
    let template: AgentTemplate
    let creating: Bool
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        let t = template
        Button(action: action) {
            VStack(alignment: .leading, spacing: 0) {
                AgentTile(id: t.id, name: t.name, glyph: t.avatar, size: 48)
                Text(t.name).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(1).minimumScaleFactor(0.85).padding(.top, 16)
                Text(t.description).font(.system(size: 13)).foregroundStyle(Color.dsFg2).lineLimit(3).fixedSize(horizontal: false, vertical: true).padding(.top, 4)
                Spacer(minLength: 10)
                HStack(spacing: 6) {
                    if creating { ProgressView().controlSize(.mini) }
                    Text(creating ? "Hatching…" : Self.writes(t.schedule)).lineLimit(1).minimumScaleFactor(0.85)
                }
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            .padding(18)
            .frame(maxWidth: .infinity, minHeight: 212, alignment: .topLeading)
            .softCard(hovering: hovering)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help("Hatch \(t.name)")
    }

    /// "Writes weekdays at 8:00", "Writes Mondays at 9:00"; "Answers when you write" with no hour.
    static func writes(_ schedule: String?) -> String {
        guard let schedule else { return "Answers when you write" }
        let text = CronText.describe(schedule)
        guard text != schedule else { return "Writes on its own" }
        let lower = ["Every", "Weekdays", "Weekends"].contains { text.hasPrefix($0) }
        return "Writes \(lower ? text.prefix(1).lowercased() + text.dropFirst() : text)"
    }
}
