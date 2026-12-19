import PiopioKit
import PiopioTranscript
import SwiftUI

/// Setup (docs/spec/56 §5.2, `D-Setup`): one sentence that says the whole line, each value a button that opens its row;
/// then boxed rows (45's settings boxes) in two columns: the line and its stations (with what each kind allows), the
/// check on the base, the limits, where it runs, and what always asks. Save applies to new jobs; a job that started
/// keeps its own copy, except tighter limits (SF1).
struct FactorySetupView: View {
    let engine: EngineController
    let factory: Factory
    @Binding var tab: FactoryTab
    @State private var limits = LimitsDraft()
    @State private var keepAwake = false
    @State private var runtimes: [String: String] = [:]
    @State private var saving = false
    @State private var error: String?
    @State private var editing: FactoryStation?
    /// The row a word of the sentence opened, lit for a moment.
    @State private var lit: String?
    /// The page's width: two columns from 900 points.
    @State private var width: CGFloat = 1000

    /// The limits as you type them; compared with the factory's to know whether Save does anything.
    struct LimitsDraft: Equatable {
        var perJobUsd = ""
        var perDayUsd = ""
        var jobMinutes = ""
        var jobTurns = ""
        var waitingForYou = ""

        init() {}
        init(_ l: FactoryLimits) {
            perJobUsd = Self.money(l.perJobUsd)
            perDayUsd = Self.money(l.perDayUsd)
            jobMinutes = "\(l.jobMinutes)"
            jobTurns = "\(l.jobTurns)"
            waitingForYou = "\(l.waitingForYou)"
        }

        static func money(_ v: Double) -> String { v.rounded() == v ? "\(Int(v))" : String(format: "%.2f", v) }
    }

    private var stations: [FactoryStation] { factory.playbook.stations }
    private var changed: Bool {
        limits != LimitsDraft(factory.limits) || keepAwake != (factory.keepAwake ?? false) || runtimes != Self.runtimes(factory)
    }

    static func runtimes(_ f: Factory) -> [String: String] {
        Dictionary(uniqueKeysWithValues: f.playbook.stations.compactMap { s in s.runtime.map { (s.id, $0) } })
    }

    var body: some View {
        ScrollViewReader { proxy in
            VStack(alignment: .leading, spacing: 18) {
                FactoryTitleRow(factory: factory, tab: $tab) {
                    if changed { Text("New jobs get your changes").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3) }
                    Button(saving ? "Saving…" : "Save") { save() }.buttonStyle(PillStyle(kind: .primary)).disabled(!changed || saving)
                        .keyboardShortcut("s", modifiers: .command)
                }
                sentence { row in
                    withAnimation { proxy.scrollTo(row, anchor: .center) }
                    lit = row
                    Task { try? await Task.sleep(for: .seconds(1.2)); if lit == row { lit = nil } }
                }
                if let error { Text(error).font(.system(size: 12.5)).foregroundStyle(Color.dsRed) }
                // Two columns where the page is wide enough; one on narrow windows (§5.2).
                Group {
                    if width >= 900 {
                        HStack(alignment: .top, spacing: 24) {
                            VStack(alignment: .leading, spacing: 22) { line; baseCheck }.frame(maxWidth: .infinity)
                            VStack(alignment: .leading, spacing: 22) { limitsBox; placeBox; asksBox }.frame(width: min(440, width * 0.42))
                        }
                    } else {
                        VStack(alignment: .leading, spacing: 22) { line; baseCheck; limitsBox; placeBox; asksBox }
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            }
        }
        .onAppear(perform: reset)
        .onChange(of: factory) { _, _ in if !changed { reset() } }
        .sheet(item: $editing) { station in
            FactoryInstructionsSheet(engine: engine, factory: factory, station: station) { editing = nil }
        }
    }

    private func reset() {
        limits = LimitsDraft(factory.limits)
        keepAwake = factory.keepAwake ?? false
        runtimes = Self.runtimes(factory)
    }

    // MARK: The sentence

    /// "Takes work from your queue in piopio, one job at a time, on this Mac. A job may spend $3 and 90 min · 150 turns;
    /// the line spends at most $15 a day and waits once 3 decisions wait for you."
    private func sentence(open: @escaping (String) -> Void) -> some View {
        let l = factory.limits
        let words: [(String, String?)] = [
            ("Takes work from", nil), ("your queue", "line"), ("in \(factory.projectName),", nil), ("one job at a time,", "limits"), ("on", nil), ("this Mac.", "place"),
            ("A job may spend", nil), (FactoryWords.usd(l.perJobUsd), "limits"), ("and", nil), ("\(l.jobMinutes) min · \(l.jobTurns) turns;", "limits"),
            ("the line spends at most", nil), ("\(FactoryWords.usd(l.perDayUsd)) a day", "limits"), ("and waits once", nil), ("\(l.waitingForYou) decisions", "limits"), ("wait for you.", nil),
        ]
        return Flow(spacing: 4, lineSpacing: 6) {
            ForEach(Array(words.enumerated()), id: \.offset) { _, w in
                if let row = w.1 {
                    Button { open(row) } label: {
                        Text(w.0).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dsFg)
                            .padding(.horizontal, 5).padding(.vertical, 1)
                            .background(Color.dsChip, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
                    }
                    .buttonStyle(.plain)
                } else {
                    Text(w.0).font(.system(size: 15)).foregroundStyle(Color.dsFg)
                }
            }
        }
    }

    // MARK: The line

    private var line: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("The line").font(.system(size: 13.5, weight: .semibold))
                Spacer()
                Menu {
                    ForEach(stations.filter { !$0.code }) { s in Button(s.name) { editing = s } }
                } label: {
                    Text("Edit a station's instructions…").font(.system(size: 13)).foregroundStyle(Color.accentColor)
                }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                .foregroundStyle(Color.accentColor)
            }
            VStack(spacing: 0) {
                HStack {
                    Text("Playbook · \(factory.playbook.name)\(factory.playbook.builtIn ? ", built in" : "")").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                    Spacer()
                    Text("\(stations.count) stations").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3)
                }
                .padding(.horizontal, 16).padding(.vertical, 10)
                ForEach(Array(stations.enumerated()), id: \.element.id) { i, s in
                    Divider()
                    stationRow(i + 1, s)
                }
            }
            .settingsRows()
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous).strokeBorder(lit == "line" ? Color.accentColor : .clear, lineWidth: 1.5))
            .id("line")
            Text("The chips are what each station's kind allows: only Implement edits, only Ship pushes. Check, Review and CI share \(factory.limits.returns) automatic sends back to Implement.")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func stationRow(_ n: Int, _ s: FactoryStation) -> some View {
        HStack(alignment: .center, spacing: 12) {
            Text("\(n)").font(.system(size: 13)).foregroundStyle(Color.dsFg3).frame(width: 14)
            VStack(alignment: .leading, spacing: 3) {
                Text(s.name).font(.system(size: 13.5, weight: .medium)).foregroundStyle(Color.dsFg)
                HStack(spacing: 5) {
                    Text(s.does).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                    ForEach(s.allows, id: \.self) { CapabilityChip(capability: $0) }
                }
            }
            Spacer(minLength: 8)
            runtime(s)
            if s.gate == true {
                Text("Asks you").font(.system(size: 12)).foregroundStyle(Color.accentColor)
                    .padding(.horizontal, 7).frame(height: 20)
                    .background(Color.dsAccentSoft, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
    }

    /// What runs the station: a model (within what its kind allows), the project's check for Check, nothing for Ship.
    @ViewBuilder private func runtime(_ s: FactoryStation) -> some View {
        if s.kind == .check {
            Text(projectCheck ?? "no check set").font(.system(size: 12, design: projectCheck == nil ? .default : .monospaced)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.middle).frame(maxWidth: 160, alignment: .trailing)
                .help(projectCheck.map { "The project's check: \($0)" } ?? "Set the project's check in its settings: Check runs it on every job")
        } else if !s.code {
            let current = runtimes[s.id]
            Menu {
                Button("The project's Build model") { runtimes[s.id] = nil }
                Divider()
                ForEach(engine.models.filter { !$0.isAgent }, id: \.self) { m in
                    Button(m.name) { runtimes[s.id] = "\(m.provider)/\(m.id)" }
                }
            } label: {
                Text(current.map { r in engine.models.first { "\($0.provider)/\($0.id)" == r }?.name ?? r } ?? "Build model")
                    .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).lineLimit(1)
            }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            .help("What runs this station. Claude Code and Codex can't yet: their commands aren't confined to Piopio's sandbox.")
        }
    }

    private var projectCheck: String? {
        engine.projects.first { $0.id == factory.project }?.check?.command
    }

    // MARK: The check on the base (SF30)

    private var baseCheck: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("The check, on the base").font(.system(size: 13.5, weight: .semibold))
            VStack(alignment: .leading, spacing: 0) {
                if let base = factory.baseCheck {
                    row(mark: base.result == .passed ? "✓" : "!", base.result == .passed ? "It passes on \(String(base.commit.prefix(7)))" : "It fails on \(String(base.commit.prefix(7)))", base.command)
                    ForEach(base.notCovered, id: \.test) { n in
                        Divider()
                        row(mark: "!", n.why == .sandbox ? "\(n.test) can't run in the sandbox" : "\(n.test) is broken on the base", n.note ?? "")
                    }
                } else {
                    row(mark: "—", projectCheck.map { "Check runs `\($0)` on every job" } ?? "No project check is set", "Running it once on the base, to list what can't be checked here, comes next.")
                }
            }
            .settingsRows()
        }
    }

    private func row(mark: String, _ title: String, _ detail: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(mark).font(.system(size: 13, weight: .bold)).foregroundStyle(mark == "✓" ? Color.dsGreen : mark == "!" ? Color.dsWarn : Color.dsFg3).frame(width: 14)
            VStack(alignment: .leading, spacing: 2) {
                Text(LocalizedStringKey(title)).font(.system(size: 13.5))
                if !detail.isEmpty { Text(detail).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
            }
            Spacer()
        }
        .padding(.horizontal, 16).padding(.vertical, 11)
    }

    // MARK: Limits (SF17, SF27, SF28)

    private var limitsBox: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Limits").font(.system(size: 13.5, weight: .semibold))
            VStack(spacing: 0) {
                limitRow("Jobs at once", note: "Two at once come later") { Text("1").font(.system(size: 13)).foregroundStyle(Color.dsFg2) }
                Divider()
                limitRow("Budget per job") { field($limits.perJobUsd, prefix: "$") }
                Divider()
                limitRow("Budget per day", note: "resets at midnight · counts toward Piopio's monthly budget") { field($limits.perDayUsd, prefix: "$") }
                Divider()
                limitRow("Work per job", note: "holds on a plan, where dollars don't") {
                    HStack(spacing: 4) {
                        field($limits.jobMinutes, width: 36)
                        Text("min ·").font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize()
                        field($limits.jobTurns, width: 40)
                        Text("turns").font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize()
                    }
                }
                Divider()
                limitRow("Decisions waiting before the line pauses") { field($limits.waitingForYou, width: 36) }
            }
            .settingsRows()
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous).strokeBorder(lit == "limits" ? Color.accentColor : .clear, lineWidth: 1.5))
            .id("limits")
        }
    }

    private func limitRow<Value: View>(_ title: String, note: String = "", @ViewBuilder value: () -> Value) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 13.5))
                if !note.isEmpty { Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            }
            Spacer()
            value()
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
    }

    private func field(_ text: Binding<String>, prefix: String = "", width: CGFloat = 56) -> some View {
        HStack(spacing: 1) {
            if !prefix.isEmpty { Text(prefix).font(.system(size: 13)).foregroundStyle(Color.dsFg2) }
            TextField("", text: text).textFieldStyle(.plain).font(.system(size: 13)).monospacedDigit().multilineTextAlignment(.trailing)
                .frame(width: width)
        }
        .padding(.horizontal, 6).frame(height: 24)
        .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
    }

    // MARK: Where it runs (SF18) and what always asks (SF15)

    private var placeBox: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Where it runs").font(.system(size: 13.5, weight: .semibold))
            VStack(spacing: 0) {
                limitRow("This Mac, while it's awake") { Text("Your cloud comes later").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3).fixedSize() }
                Divider()
                limitRow("Keep this Mac awake while jobs run", note: "Only while a job is working") { Toggle("", isOn: $keepAwake).toggleStyle(.switch).controlSize(.small).labelsHidden() }
            }
            .settingsRows()
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous).strokeBorder(lit == "place" ? Color.accentColor : .clear, lineWidth: 1.5))
            .id("place")
        }
    }

    private var asksBox: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Always asks").font(.system(size: 13.5, weight: .semibold))
            VStack(spacing: 0) {
                limitRow("Writing the brief, and shipping") { Text("Supervised · can't be lowered").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3).fixedSize() }
            }
            .settingsRows()
        }
    }

    // MARK: Save

    private func save() {
        func number(_ s: String) -> Double? { Double(s.replacingOccurrences(of: ",", with: ".").trimmingCharacters(in: .whitespaces)) }
        guard let perJob = number(limits.perJobUsd), let perDay = number(limits.perDayUsd), let minutes = number(limits.jobMinutes), let turns = number(limits.jobTurns), let waiting = number(limits.waitingForYou) else {
            error = "Each limit is a number."
            return
        }
        let bind = stations.filter { !$0.code }.map { FactoriesUpdateParams.Bind(station: $0.id, runtime: runtimes[$0.id]) }
        saving = true
        Task {
            defer { saving = false }
            do {
                try await engine.updateFactory(FactoriesUpdateParams(
                    id: factory.id,
                    limits: .init(perJobUsd: perJob, perDayUsd: perDay, jobMinutes: Int(minutes), jobTurns: Int(turns), waitingForYou: Int(waiting)),
                    bind: bind,
                    keepAwake: keepAwake
                ))
                error = nil
            } catch { self.error = error.localizedDescription }
        }
    }
}

/// A station's instructions (SF2): what its conversation is told. Editing a built-in playbook copies it to your skills
/// library first, so the built-in one never changes.
struct FactoryInstructionsSheet: View {
    let engine: EngineController
    let factory: Factory
    let station: FactoryStation
    let done: () -> Void
    @State private var text = ""
    @State private var error: String?
    @State private var saving = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("\(station.name)'s instructions").font(.system(size: 15, weight: .semibold))
            Text(factory.playbook.builtIn
                 ? "\(factory.playbook.name) is built in: saving makes your own copy in your skills library, and this factory uses it from then on. New jobs get it."
                 : "Part of \(factory.playbook.name), in your skills library. New jobs get your changes.")
                .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            TextEditor(text: $text)
                .font(.system(size: 12.5, design: .monospaced))
                .scrollContentBackground(.hidden)
                .padding(8)
                .background(Color.dsField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .frame(minHeight: 320)
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed) }
            HStack {
                Spacer()
                Button("Cancel", action: done).buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button(saving ? "Saving…" : "Save") { save() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.return, modifiers: .command)
                    .disabled(saving || text == station.instructions || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(20)
        .frame(width: 640)
        .onAppear { text = station.instructions }
    }

    private func save() {
        saving = true
        Task {
            do {
                try await engine.updateFactory(FactoriesUpdateParams(id: factory.id, instructions: .init(station: station.id, text: text)))
                done()
            } catch {
                self.error = error.localizedDescription
                saving = false
            }
        }
    }
}
