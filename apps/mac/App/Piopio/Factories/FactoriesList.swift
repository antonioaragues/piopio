import PiopioKit
import PiopioTranscript
import SwiftUI

/// All factories (docs/spec/56 §5.1, SF24): today's spend against every line's day, then the factories by project, a row
/// each: what it takes, the last thing it did or why it stopped, its stations as dots with the jobs at each, its state,
/// and what it shipped this week. With none, the playbooks to start from.
struct FactoriesPage: View {
    let engine: EngineController
    @Binding var item: SidebarItem
    @State private var asked = NewFactoryRequest.shared
    /// The project the sheet opens with; nil while it's closed.
    @State private var making: Making?

    private struct Making: Identifiable {
        let project: String?
        /// The playbook chosen on the empty page.
        var playbook: String?
        var id: String { "\(project ?? "")|\(playbook ?? "")" }
    }

    private struct Group: Identifiable {
        let id: String
        let name: String
        let factories: [Factory]
    }

    private var groups: [Group] {
        Dictionary(grouping: engine.factories, by: \.project)
            .map { id, list in Group(id: id, name: list[0].projectName, factories: list) }
            .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    var body: some View {
        VStack(spacing: 0) {
            PageHeader("Factories") {
                if !engine.factories.isEmpty { Button("New Factory…") { making = Making(project: nil) }.buttonStyle(PillStyle(kind: .toolbar)) }
            }
            if engine.factories.isEmpty {
                // The built-in playbooks are always there: with none, the engine hasn't answered yet.
                if engine.factoryPlaybooks.isEmpty { ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity) } else { empty }
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 24) {
                        summary
                        ForEach(groups) { g in
                            VStack(alignment: .leading, spacing: 8) {
                                FactorySectionHead(title: g.name)
                                VStack(spacing: 0) {
                                    ForEach(g.factories) { f in
                                        Button { item = .factory(f.id) } label: { FactoryListRow(factory: f) }.buttonStyle(.plain)
                                        if f.id != g.factories.last?.id { Divider().padding(.leading, 14) }
                                    }
                                }
                                .settingsRows()
                            }
                        }
                    }
                    .padding(.horizontal, 40).padding(.top, 14).padding(.bottom, 40)
                    .frame(maxWidth: 1000).frame(maxWidth: .infinity)
                }
            }
        }
        .background(Color.dsWin)
        .sheet(item: $making) { m in
            NewFactorySheet(engine: engine, project: m.project, playbook: m.playbook) { made in
                making = nil
                if let made { item = .factory(made.id) }
            }
        }
        // New › Factory, ⌘K and a project's settings open the sheet here, with the project chosen.
        .onAppear {
            takeRequest()
            // Captures: PIOPIO_DEMO_FACTORY_TAB=new opens the sheet.
            if DebugAutomation.enabled, ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"] == "new" { making = Making(project: nil) }
        }
        .onChange(of: asked.waiting) { takeRequest() }
    }

    private func takeRequest() {
        guard asked.waiting else { return }
        asked.waiting = false
        making = Making(project: asked.project)
    }

    private var summary: some View {
        HStack(alignment: .center, spacing: 16) {
            Text("Factories").font(.system(size: 28, weight: .bold)).tracking(-0.6).foregroundStyle(Color.dsFg)
            Spacer(minLength: 12)
            VStack(alignment: .trailing, spacing: 2) {
                if let today = FactoryWords.todayAcross(engine.factories) { Text(today).font(.system(size: 13)).foregroundStyle(Color.dsFg2) }
                let now = FactoryWords.now(engine.factories)
                if !now.isEmpty { Text(now).font(.system(size: 12.5)).foregroundStyle(Color.dsFg3) }
            }
        }
    }

    /// With no factory: a card per playbook with its steps drawn; one opens New factory with it chosen.
    private var empty: some View {
        GeometryReader { geo in
            ScrollView {
                VStack(spacing: 12) {
                    VStack(spacing: 6) {
                        Text("Start your first factory").font(.system(size: 17, weight: .semibold)).foregroundStyle(Color.dsFg)
                        Text("It turns work into pull requests. \(Text("Blue steps").foregroundStyle(Color.accentColor)) wait for you.")
                            .font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                    }
                    .padding(.bottom, 12)
                    ForEach(engine.factoryPlaybooks, id: \.ref) { p in
                        Button { making = Making(project: nil, playbook: p.ref) } label: { FactoryPlaybookCard(playbook: p) }.buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 40).padding(.vertical, 40)
                .frame(maxWidth: 700).frame(maxWidth: .infinity)
                .frame(minHeight: geo.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
    }
}

/// A playbook to start from: its name, what it's for in a few words, and its steps in columns of the same width, blue
/// where the job waits for you.
struct FactoryPlaybookCard: View {
    let playbook: FactoryPlaybook
    @State private var hovering = false

    private var symbol: String {
        switch playbook.ref {
        case "builtin:issue-to-pr": "arrow.triangle.pull"
        case "builtin:bug-fixer": "ladybug"
        default: "shippingbox"
        }
    }

    private var about: String {
        switch playbook.ref {
        case "builtin:issue-to-pr": "Any change"
        case "builtin:bug-fixer": "A failing test first, then the fix"
        default: "Yours"
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 8) {
                Image(systemName: symbol).font(.system(size: 14)).foregroundStyle(Color.dsFg2).frame(width: 18)
                Text(playbook.name).font(.system(size: 13.5, weight: .medium)).foregroundStyle(Color.dsFg).lineLimit(1)
                Text(about).font(.system(size: 13)).foregroundStyle(Color.dsFg2).lineLimit(1)
                Spacer(minLength: 8)
                Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
            }
            HStack(alignment: .top, spacing: 0) {
                ForEach(Array(playbook.stations.enumerated()), id: \.element.id) { i, s in
                    let asks = s.gate == true
                    VStack(spacing: 6) {
                        HStack(spacing: 0) {
                            Rectangle().fill(i == 0 ? .clear : Color.dsLine).frame(height: 1)
                            Circle().fill(asks ? Color.accentColor : .clear).overlay(Circle().strokeBorder(asks ? .clear : Color.dsFg3, lineWidth: 1)).frame(width: 9, height: 9)
                            Rectangle().fill(i == playbook.stations.count - 1 ? .clear : Color.dsLine).frame(height: 1)
                        }
                        Text(s.name).font(.system(size: 11.5)).foregroundStyle(asks ? Color.accentColor : Color.dsFg2).lineLimit(1).minimumScaleFactor(0.8)
                    }
                    .frame(maxWidth: .infinity)
                    .help(asks ? "\(s.does) · waits for you" : s.does)
                }
            }
        }
        .padding(14)
        .settingsRows()
        .overlay(RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous).strokeBorder(hovering ? Color.dsFg3 : .clear, lineWidth: 1))
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(playbook.name). \(about). Steps: \(playbook.stations.map { $0.gate == true ? "\($0.name), waits for you" : $0.name }.joined(separator: "; "))")
        .accessibilityAddTraits(.isButton)
    }
}

/// A project's settings (§5.1): the factories that work there, and New Factory with the project chosen.
struct ProjectFactoriesLink: View {
    let engine: EngineController
    let project: ProjectInfo
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let mine = engine.factories.filter { $0.project == project.id }
        VStack(alignment: .leading, spacing: 10) {
            Text(mine.isEmpty ? "A factory takes work in, from issues or a queue, and ships it as pull requests you merge. None works here yet." : "Each takes work in and ships it as pull requests you merge.")
                .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            ForEach(mine) { f in
                Button { open(.factory(f.id)) } label: {
                    HStack(spacing: 8) {
                        Text(FactoryWords.short(f)).font(.system(size: 13)).foregroundStyle(f.state == .active ? Color.dsFg : Color.dsFg2).lineLimit(1)
                        Spacer(minLength: 8)
                        Text(FactoryWords.state(f)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            HStack(spacing: 16) {
                if !mine.isEmpty { Button("\(mine.count) \(mine.count == 1 ? "factory works" : "factories work") here ›") { open(.factories) } }
                Button("New Factory…", action: new)
            }
            .buttonStyle(.plain).foregroundStyle(Color.accentColor).font(.system(size: 12.5))
        }
        // Captures: PIOPIO_DEMO_FACTORY_TAB=from-project goes on to the New factory sheet, as the button does.
        .onAppear { if DebugAutomation.enabled, ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"] == "from-project" { new() } }
    }

    private func new() {
        dismiss()
        Task {
            // This sheet goes first: a window shows one at a time.
            try? await Task.sleep(for: .milliseconds(400))
            NewFactoryRequest.open(project: project.id)
        }
    }

    private func open(_ item: SidebarItem) {
        dismiss()
        NotificationCenter.default.post(name: .selectItem, object: item.raw)
    }
}

/// Asking for the New Factory sheet from anywhere: it opens on All factories.
@MainActor @Observable final class NewFactoryRequest {
    static let shared = NewFactoryRequest()
    var waiting = false
    private(set) var project: String?

    static func open(project: String? = nil) {
        shared.project = project
        shared.waiting = true
        NotificationCenter.default.post(name: .selectItem, object: SidebarItem.factories.raw)
    }
}

/// A factory's row on All factories.
struct FactoryListRow: View {
    let factory: Factory

    private var f: Factory { factory }

    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 7) {
                    if f.waiting > 0 { StatusDot(status: .waiting) }
                    Text(FactoryWords.short(f)).font(.system(size: 13.5, weight: .medium)).foregroundStyle(Color.dsFg).lineLimit(1)
                }
                Text(FactoryWords.takes(f)).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1)
                Text(FactoryWords.last(f)).font(.system(size: 12)).foregroundStyle(f.state == .stopped ? Color.dsWarn : Color.dsFg3).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            FactoryStationDots(factory: f)
            VStack(alignment: .trailing, spacing: 3) {
                Text(FactoryWords.state(f)).font(.system(size: 12.5)).foregroundStyle(f.state == .stopped ? Color.dsWarn : Color.dsFg2)
                if f.state != .draft { Text("\(f.shippedThisWeek) shipped this week").font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
            }
            .lineLimit(1).frame(width: 236, alignment: .trailing)
            Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
        }
        .padding(.horizontal, 14).padding(.vertical, 11)
        .contentShape(Rectangle())
        .help(f.state == .stopped ? FactoryWords.last(f) : f.name)
        .accessibilityElement(children: .combine)
    }
}

/// The line's stations as dots, with the jobs at each above: blue where they wait for you, filled where one works, amber
/// where the line stopped with it.
struct FactoryStationDots: View {
    let factory: Factory

    var body: some View {
        HStack(alignment: .bottom, spacing: 0) {
            ForEach(Array(factory.playbook.stations.enumerated()), id: \.element.id) { i, station in
                let at = factory.stationJobs.first { $0.station == station.id }
                let n = (at?.waiting ?? 0) + (at?.working ?? 0) + (at?.held ?? 0)
                if i > 0 { Rectangle().fill(Color.dsLine).frame(width: 12, height: 1).padding(.bottom, 3.5) }
                VStack(spacing: 3) {
                    Text(n > 0 ? "\(n)" : " ").font(.system(size: 10.5)).monospacedDigit().foregroundStyle(Color.dsFg2)
                    Circle().fill(n > 0 ? color(at) : .clear).overlay(Circle().strokeBorder(n > 0 ? .clear : Color.dsFg3.opacity(0.5), lineWidth: 1)).frame(width: 8, height: 8)
                }
                .frame(width: 10)
                .help(words(station.name, at))
            }
        }
        .opacity(factory.state == .active ? 1 : 0.6)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(factory.playbook.stations.compactMap { s in factory.stationJobs.first { $0.station == s.id }.map { words(s.name, $0) } }.joined(separator: ", "))
    }

    private func color(_ at: Factory.StationJob?) -> Color {
        if (at?.waiting ?? 0) > 0 { return Color.accentColor }
        return factory.state == .stopped ? Color.dsWarn : (at?.working ?? 0) > 0 ? Color.dsFg : Color.dsFg3
    }

    /// "Implement: 1 working, 1 held".
    private func words(_ name: String, _ at: Factory.StationJob?) -> String {
        guard let at else { return name }
        let parts = [(at.waiting, at.waiting == 1 ? "waits for you" : "wait for you"), (at.working, "working"), (at.held, factory.state == .stopped ? "stopped there" : "on hold")].filter { $0.0 > 0 }.map { "\($0.0) \($0.1)" }
        return "\(name): \(parts.joined(separator: ", "))"
    }
}
