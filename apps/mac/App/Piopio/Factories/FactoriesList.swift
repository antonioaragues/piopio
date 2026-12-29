import PiopioKit
import PiopioTranscript
import SwiftUI

/// All factories (docs/spec/56 §5.1, SF24; docs/design/sections): each one a card with its line drawn, the jobs at each
/// step, and what waits for you there or the last thing it did. With none, the playbooks to start from.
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

    /// By project, then in the order they came; drafts, where nothing runs, last.
    private var factories: [Factory] {
        engine.factories.sorted {
            if ($0.state == .draft) != ($1.state == .draft) { return $1.state == .draft }
            let order = $0.projectName.localizedStandardCompare($1.projectName)
            return order == .orderedSame ? $0.createdAt < $1.createdAt : order == .orderedAscending
        }
    }

    var body: some View {
        Group {
            if !engine.factories.isEmpty {
                SectionPage(title: "Factories", state: FactoryWords.across(engine.factories), waits: engine.factoriesWaiting > 0, tag: "Experimental") {
                    Button("New Factory…") { making = Making(project: nil) }.buttonStyle(PillStyle(kind: .outline))
                } content: {
                    VStack(spacing: 14) {
                        ForEach(factories) { f in FactoryCard(engine: engine, factory: f) { item = $0 } }
                    }
                    .padding(.top, 26)
                }
            } else if engine.factoryPlaybooks.isEmpty {
                // The built-in playbooks are always there: with none, the engine hasn't answered yet.
                ProgressView().controlSize(.small).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                empty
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

    /// With no factory: a card per playbook with its line drawn; one opens New factory with it chosen.
    private var empty: some View {
        AskPage {
            TitleTag("Experimental").padding(.bottom, 10)
            AskTitle("What shall we turn into pull requests?")
            VStack(spacing: 14) {
                ForEach(engine.factoryPlaybooks, id: \.ref) { p in
                    Button { making = Making(project: nil, playbook: p.ref) } label: { FactoryPlaybookCard(playbook: p) }.buttonStyle(.plain)
                }
            }
            HStack(spacing: 8) {
                WaitingDot(size: 9).accessibilityHidden(true)
                Text("Runs from issue to pull request. You decide when to merge.").fixedSize(horizontal: false, vertical: true)
            }
            .askFoot()
        }
    }
}

/// A playbook to start from: its name, what it's for in a few words, and its line: each step with what it does, yolk
/// where the job waits for you.
struct FactoryPlaybookCard: View {
    let playbook: FactoryPlaybook
    @State private var hovering = false

    private var symbol: String {
        switch playbook.ref {
        case "builtin:issue-to-pr": "arrow.triangle.pull"
        case "builtin:bug-fixer": "ladybug"
        case "builtin:dependency-keeper": "arrow.triangle.2.circlepath"
        case "builtin:test-writer": "checklist"
        case "builtin:docs-keeper": "book"
        default: "shippingbox"
        }
    }

    private var about: String {
        switch playbook.ref {
        case "builtin:issue-to-pr": "any change"
        case "builtin:bug-fixer": "a failing test first, then the fix"
        case "builtin:dependency-keeper": "one update a week"
        case "builtin:test-writer": "changes that came without tests"
        case "builtin:docs-keeper": "docs that fell behind the code"
        default: "yours"
        }
    }

    /// What a step does in two or three words, to fit under it: Piopio's own in short; yours as you wrote it.
    private func does(_ s: FactoryStation) -> String {
        guard playbook.builtIn else { return s.does }
        return switch s.id {
        case "specify": "writes the brief"
        case "implement": "code and tests"
        case "triage": "one clear bug?"
        case "reproduce": "a test that fails"
        case "fix": "makes it pass"
        case "update": "versions, fixes"
        case "check": playbook.ref == "builtin:test-writer" ? "on old code too" : "evidence"
        case "review": "reads the diff"
        case "ship": "a draft PR"
        // “What's outdated”, “Tests only”.
        default: s.does.prefix(1).lowercased() + s.does.dropFirst()
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 8) {
                Image(systemName: symbol).font(.system(size: 14)).foregroundStyle(Color.dsFg2).frame(width: 18)
                Text("\(Text(playbook.name).fontWeight(.semibold).foregroundStyle(Color.dsFg)) · \(about)").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                Spacer(minLength: 8)
                Text("Start ›").font(.system(size: 13)).foregroundStyle(hovering ? Color.dsFg : Color.dsFg2)
            }
            .lineLimit(1)
            HStack(alignment: .top, spacing: 0) {
                ForEach(Array(playbook.stations.enumerated()), id: \.element.id) { i, s in
                    let waits = s.kind == .ship || (s.gate == true && s.kind != .specify)
                    VStack(spacing: 8) {
                        FactoryLineMark(first: i == 0, last: i == playbook.stations.count - 1) {
                            if waits { WaitingDot(size: 14) } else { FactoryEmptyStop(size: 14) }
                        }
                        VStack(spacing: 2) {
                            Text(s.name).font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(1).minimumScaleFactor(0.8)
                            Text(does(s)).font(.system(size: 11)).foregroundStyle(Color.dsFg2).lineLimit(2).multilineTextAlignment(.center)
                                .padding(.horizontal, 2)
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .help(waits ? "\(s.does) · waits for you" : s.does)
                }
            }
        }
        .padding(18)
        .softCard(hovering: hovering)
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(playbook.name). \(about). Steps: \(playbook.stations.map { $0.gate == true ? "\($0.name), waits for you" : $0.name }.joined(separator: "; "))")
        .accessibilityAddTraits(.isButton)
    }
}

/// A stop on a factory's line: the line comes in on its left and goes on to its right.
struct FactoryLineMark<Stop: View>: View {
    let first: Bool
    let last: Bool
    @ViewBuilder var stop: Stop

    var body: some View {
        HStack(spacing: 0) {
            Rectangle().fill(first ? .clear : Color.dsLine).frame(height: 1)
            stop
            Rectangle().fill(last ? .clear : Color.dsLine).frame(height: 1)
        }
    }
}

struct FactoryEmptyStop: View {
    let size: CGFloat
    var body: some View { Circle().strokeBorder(Color.dsFg3, lineWidth: 1).frame(width: size, height: size) }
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
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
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
            .buttonStyle(.plain).foregroundStyle(Color.accentColor).font(.system(size: 12))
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

/// Factories turned off (docs/spec/56 SF43) with one of their pages open: it isn't there any more.
struct LeavesFactories: ViewModifier {
    let engine: EngineController
    @Binding var item: SidebarItem

    func body(content: Content) -> some View {
        content.onChange(of: engine.factoriesOn) { _, on in
            guard !on else { return }
            switch item {
            case .factories, .factory, .factoryJob: item = .home
            default: break
            }
        }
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

/// A factory on All factories: its name and project, its line with the jobs at each step, and under it what waits for you
/// there, what it's working on, or the last thing it did.
struct FactoryCard: View {
    let engine: EngineController
    let factory: Factory
    let open: (SidebarItem) -> Void
    /// Its jobs, read when it changes: the list only counts them.
    @State private var jobs: [FactoryJob] = []
    @State private var hovering = false

    private var f: Factory { factory }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 18) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(FactoryWords.short(f)).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dsFg).layoutPriority(1)
                    Text(f.projectName).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                    Spacer(minLength: 8)
                    Text(FactoryWords.mark(f)).font(.system(size: 13)).foregroundStyle(f.state == .stopped || f.hold != nil ? Color.dsWarn : Color.dsFg2).fixedSize()
                }
                .lineLimit(1)
                FactoryLine(factory: f)
            }
            .padding(18)
            Rectangle().fill(Color.dsLine).frame(height: 0.5)
            foot.padding(.horizontal, 18).frame(minHeight: 44)
        }
        .softCard(hovering: hovering)
        .contentShape(Rectangle())
        .onTapGesture { open(.factory(f.id)) }
        .onHover { hovering = $0 }
        .help(FactoryWords.takes(f))
        .task(id: engine.factoriesGeneration) { if let got = await engine.factory(f.id) { jobs = got.jobs } }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("\(FactoryWords.short(f)), \(f.projectName), \(FactoryWords.state(f))")
        .accessibilityAction(named: "Open") { open(.factory(f.id)) }
    }

    @ViewBuilder private var foot: some View {
        let asks = jobs.filter { $0.gate != nil && ($0.status == .waitingYou || $0.status == .waitingAccept) }.min { ($0.gate?.at ?? "") < ($1.gate?.at ?? "") }
        HStack(spacing: 8) {
            if f.state == .stopped {
                Text(FactoryWords.last(f)).foregroundStyle(Color.dsWarn).help(FactoryWords.last(f))
            } else if let asks, let gate = asks.gate {
                WaitingDot().accessibilityHidden(true)
                Text("\(Text(FactoryWords.named(asks)).foregroundStyle(Color.dsFg)) \(gate.kind == .note ? "waits for your OK on its \(FactoryWords.station(asks).lowercased())" : FactoryWords.asks(gate.kind))\(f.waiting > 1 ? ", and \(f.waiting - 1) more" : "")")
                Spacer(minLength: 8)
                Button { open(.factoryJob(asks.id)) } label: { Text("Review").underline().foregroundStyle(Color.dsFg) }.buttonStyle(.plain).fixedSize()
                    .accessibilityLabel("Review \(FactoryWords.named(asks))")
            } else if f.state == .draft, f.trial == nil {
                Text("Not active yet. Try it once on a real issue, then turn it on.")
            } else if let job = jobs.first(where: { $0.status == .working }) {
                Text("\(Text(FactoryWords.named(job)).foregroundStyle(Color.dsFg)) · \(FactoryWords.doing(job))")
            } else {
                Text(FactoryWords.quiet(f))
            }
        }
        .font(.system(size: 13)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.tail)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The line across a factory's card: its steps by name, the jobs at each in a circle, yolk where they wait for you.
struct FactoryLine: View {
    let factory: Factory

    var body: some View {
        let stations = factory.playbook.stations
        HStack(alignment: .top, spacing: 0) {
            ForEach(Array(stations.enumerated()), id: \.element.id) { i, s in
                let at = factory.stationJobs.first { $0.station == s.id }
                VStack(spacing: 7) {
                    FactoryLineMark(first: i == 0, last: i == stations.count - 1) { stop(at) }.frame(height: 22)
                    Text(s.name).font(.system(size: 12)).foregroundStyle(count(at) > 0 ? Color.dsFg : Color.dsFg2).lineLimit(1).minimumScaleFactor(0.8)
                }
                .frame(maxWidth: .infinity)
                .help(words(s.name, at))
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(stations.compactMap { s in factory.stationJobs.first { $0.station == s.id && count($0) > 0 }.map { words(s.name, $0) } }.joined(separator: ", "))
    }

    private func count(_ at: Factory.StationJob?) -> Int { (at?.waiting ?? 0) + (at?.working ?? 0) + (at?.held ?? 0) }

    @ViewBuilder private func stop(_ at: Factory.StationJob?) -> some View {
        let n = count(at)
        if n == 0 {
            FactoryEmptyStop(size: 12)
        } else {
            let waits = (at?.waiting ?? 0) > 0
            let number = Text("\(n)").font(.system(size: 12, weight: .semibold)).monospacedDigit()
            if waits {
                WaitingDot(size: 22).overlay { number.foregroundStyle(Color(nsColor: DS.waitingInk)) }
            } else if factory.state == .stopped {
                Circle().strokeBorder(Color.dsWarn, lineWidth: 1).frame(width: 22, height: 22).overlay { number.foregroundStyle(Color.dsWarn) }
            } else {
                Circle().fill((at?.working ?? 0) > 0 ? Color.dsInv : Color.dsTrack).frame(width: 22, height: 22)
                    .overlay { number.foregroundStyle((at?.working ?? 0) > 0 ? Color.dsInvFg : Color.dsFg2) }
            }
        }
    }

    /// "Implement: 1 working, 1 held".
    private func words(_ name: String, _ at: Factory.StationJob?) -> String {
        guard let at else { return name }
        let parts = [(at.waiting, at.waiting == 1 ? "waits for you" : "wait for you"), (at.working, "working"), (at.held, factory.state == .stopped ? "stopped there" : "on hold")].filter { $0.0 > 0 }.map { "\($0.0) \($0.1)" }
        return parts.isEmpty ? name : "\(name): \(parts.joined(separator: ", "))"
    }
}
