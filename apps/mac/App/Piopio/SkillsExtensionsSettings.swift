import PiopioKit
import SwiftUI

/// Settings › Skills & extensions (docs/spec/45 §2.5, SA7): four rows, each opening its own page, instead of four
/// lists stacked on one. Skills and subagents are text and work everywhere; hooks and package extensions run code, in
/// Build only.
struct SkillsExtensionsPane: View {
    let engine: EngineController
    @State private var sub: Sub?
    @State private var skills: [SkillInfo] = []
    @State private var subagents: [CustomSubagentInfo] = []
    @State private var hooks: [HookInfo] = []
    @State private var packages: [PiPackage] = []
    @State private var router = SettingsRouter.shared

    enum Sub { case skills, subagents, hooks, packages }

    var body: some View {
        Group {
            switch sub {
            case .skills:
                page("Skills", "How to do a kind of task, written by you or by /learn. A package's skills stay with the package.") {
                    YourSkillsCard(engine: engine)
                }
            case .subagents:
                page("Subagents", "Helpers a conversation hands work to, each with its own instructions, model and tools.") {
                    YourSubagentsCard(engine: engine)
                }
            case .hooks:
                page("Hooks", "A command that runs every time, at the moment you pick. A project's own hooks are in its settings.") {
                    HooksCard(engine: engine)
                }
            case .packages:
                ExtensionsPane(engine: engine) { sub = nil }
            case nil:
                main
            }
        }
        .onChange(of: router.target, initial: true) { take() }
        .task(id: sub == nil) { if sub == nil { await load() } }
    }

    private func page<Content: View>(_ title: String, _ summary: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsBackLink(title: "Skills & extensions") { sub = nil }
            SettingsHeader(title: title, summary: summary)
            content()
        }
    }

    private var main: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsHeader(title: "Skills & extensions", summary: summary) {
                Button { NSWorkspace.shared.open(galleryURL) } label: { Label("Browse pi.dev", systemImage: "arrow.up.right").font(.system(size: 12.5)) }
                    .buttonStyle(PillStyle(kind: .toolbar))
            }
            ListCard {
                row("Skills", symbol: "text.book.closed", what: "How to do a kind of task, written by you or /learn",
                    items: skills.map(\.name), empty: "None yet", count: skills.count) { sub = .skills }
                RowDivider()
                row("Subagents", symbol: "person.2", what: "Helpers a conversation hands work to",
                    items: subagents.map(\.name), empty: "None yet", count: subagents.count) { sub = .subagents }
                if build {
                    RowDivider()
                    row("Hooks", symbol: "bolt", what: "A command that runs when something happens in Build",
                        items: hooks.map { $0.sentence.isEmpty ? $0.name : $0.sentence }, empty: "None yet", count: hooks.count) { sub = .hooks }
                }
                RowDivider()
                row("Packages", symbol: "shippingbox", what: "pi packages from npm, git or a folder",
                    items: packages.map(PackageText.name), empty: "None installed", count: packages.count, updates: updates) { sub = .packages }
            }
            HStack(spacing: 18) {
                legend(.dsGreen, "Skills and subagents work everywhere")
                legend(.dsAmber, build ? "Hooks and extensions run code, in Build only" : "Extensions run code, only in Build (off in General › Areas)")
            }
            .padding(.top, 12)
        }
    }

    private var updates: Int { packages.filter { $0.latest != nil }.count }
    /// Hooks run only in Build: with Build hidden, their row goes (Settings follows Areas, spec 45 SR6).
    private var build: Bool { Areas.shared.contains(.build) }

    private var summary: String {
        func n(_ count: Int, _ noun: String) -> String { "\(count) \(noun)\(count == 1 ? "" : "s")" }
        return [n(skills.count, "skill"), n(subagents.count, "subagent"), n(hooks.count, "hook"), n(packages.count, "package"), "shared with the pi CLI"].joined(separator: " · ")
    }

    private func row(_ name: String, symbol: String, what: String, items: [String], empty: String, count: Int, updates: Int = 0, open: @escaping () -> Void) -> some View {
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: symbol).font(.system(size: 14, weight: .medium)).foregroundStyle(Color.dsFg2)
                    .frame(width: 34, height: 34).background(Color.dsChip, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Color.dsFg)
                    Text(what).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                    Text(items.isEmpty ? empty : items.joined(separator: ", ")).font(.system(size: 11.5)).foregroundStyle(Color.dsFg3).lineLimit(1).truncationMode(.tail)
                }
                Spacer(minLength: 12)
                if updates > 0 {
                    Text("\(updates) update\(updates == 1 ? "" : "s")").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Color.accentColor)
                        .padding(.horizontal, 9).frame(height: 22).background(Color.dsAccentSoft, in: Capsule())
                } else {
                    Text("\(count)").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3)
                }
                Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3)
            }
            .padding(.horizontal, 14).frame(minHeight: 70)
            .contentShape(Rectangle())
        }
        .buttonStyle(HoverRowStyle())
    }

    private func legend(_ color: Color, _ text: String) -> some View {
        HStack(spacing: 7) {
            Circle().fill(color).frame(width: 7, height: 7)
            Text(text).font(.system(size: 12)).foregroundStyle(Color.dsFg3)
        }
    }

    /// A link's target, if it's one of this page's four.
    private func take() {
        guard let target = router.take({ t in
            switch t {
            case .skillsList, .subagents, .hooks, .packages: true
            default: false
            }
        }) else { return }
        switch target {
        case .skillsList: sub = .skills
        case .subagents: sub = .subagents
        case .hooks: sub = .hooks
        case .packages: sub = .packages
        default: break
        }
    }

    private func load() async {
        guard let client = engine.client else { return }
        skills = ((try? await client.call("skills.list", SkillsListParams(), as: SkillsResult.self).skills) ?? []).filter { $0.where == .yours }.sorted { $0.name < $1.name }
        subagents = ((try? await client.call("subagents.list", SubagentsListParams(), as: SubagentsResult.self).subagents) ?? []).filter { $0.where == .yours }
        hooks = ((try? await client.call("hooks.list", HooksListParams(project: nil), as: HooksResult.self))?.hooks ?? []).filter { $0.where == .yours }
        packages = (try? await client.call("packages.list", Empty(), as: PackagesResult.self).packages) ?? []
    }
}
