import PiopioKit
import SwiftUI

/// Edit the Line… (docs/spec/56 SF45): a factory's steps, in order. Drag one to move it, or use its menu; add steps of
/// the kinds there are; change a step's name, what it's told and whether it asks you. The engine says which rule the
/// line breaks, under the step it's about, and Save waits until it's solved. Everything happens in this one sheet: a
/// step, taking Reproduce out, and which other factories get the line are pages of it.
struct FactoryLineSheet: View {
    let engine: EngineController
    let factory: Factory
    let done: () -> Void
    @State private var line: FactoryLineDraft?
    /// As it opened, to know whether anything changed.
    @State private var opened: FactoryLineDraft?
    @State private var others: [FactoriesLineResult.Other] = []
    @State private var builtIn = false
    @State private var problems: [FactoriesLineCheckResult.Problem] = []
    /// The steps the problems are about: Save waits for the engine's word on what's here now.
    @State private var checked: [FactoryStationDraft]?
    @State private var page = Page.line
    /// The step being edited, not in the line until Done.
    @State private var step: FactoryLineDraft.Step?
    @State private var also: Set<String> = []
    @State private var target: UUID?
    @State private var saving = false
    @State private var error: String?

    private enum Page { case line, step, takeOut, others }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let line {
                switch page {
                case .line: editor(line)
                case .step: if let step { stepEditor(step) }
                case .takeOut: takeOut(line)
                case .others: otherFactories
                }
            } else {
                Text("Edit the line").font(.system(size: 15, weight: .semibold))
                if let error { problem(error) } else { ProgressView().controlSize(.small) }
                HStack {
                    Spacer()
                    Button("Cancel", action: done).buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                }
            }
        }
        .padding(20)
        .frame(width: 560)
        .task { await load() }
        .task(id: line?.stations) { await check() }
    }

    // MARK: The line

    @ViewBuilder private func editor(_ line: FactoryLineDraft) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Edit the line").font(.system(size: 15, weight: .semibold))
            Text(builtIn ? "Drag a step to move it. Piopio's \(factory.playbook.name) stays as it is: this saves a line of yours." : "Drag a step to move it. New jobs get your changes; those under way finish with the line they started on.")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
        field("Name", text: Binding(get: { self.line?.name ?? "" }, set: { self.line?.name = $0 }))
        ScrollView {
            VStack(spacing: 0) {
                ForEach(Array(line.steps.enumerated()), id: \.element.id) { i, s in
                    if i > 0 { Divider() }
                    row(line, s)
                    ForEach(problems.filter { $0.at == i }, id: \.self) { p in warning(p.text) }
                }
            }
            .settingsRows()
            .animation(.easeOut(duration: 0.18), value: line.steps.map(\.id))
        }
        .frame(height: min(440, CGFloat(line.steps.count) * 53 + CGFloat(problems.filter { $0.at != nil }.count) * 30 + 2))
        .scrollBounceBehavior(.basedOnSize)
        // What isn't about one step: a line with no Implement.
        ForEach(problems.filter { $0.at == nil }, id: \.self) { p in Text(p.text).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
        if let error { problem(error) }
        HStack(spacing: 8) {
            Menu {
                ForEach(line.addable, id: \.self) { p in
                    Button { change { $0.add(p) } } label: {
                        Text(p.name)
                        Text(p.does)
                    }
                }
            } label: {
                Label("Add a Step", systemImage: "plus")
            }
            .menuStyle(.button).buttonStyle(PillStyle(kind: .outline)).menuIndicator(.hidden).fixedSize()
            Spacer()
            if !problems.isEmpty { Text("Save waits until it's solved.").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            Button("Cancel", action: done).buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
            Button(saving ? "Saving…" : "Save") { if others.isEmpty { save() } else { error = nil; page = .others } }
                .buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.return, modifiers: .command).disabled(!ready(line))
        }
    }

    private func ready(_ line: FactoryLineDraft) -> Bool {
        !saving && line != opened && !line.name.trimmingCharacters(in: .whitespaces).isEmpty && problems.isEmpty && checked == line.stations
    }

    private func row(_ line: FactoryLineDraft, _ s: FactoryLineDraft.Step) -> some View {
        let fixed = s.kind == .ship
        return HStack(spacing: 10) {
            Image(systemName: fixed ? "lock" : "line.3.horizontal").font(.system(size: 11)).foregroundStyle(Color.dsFg3).frame(width: 14)
                .help(fixed ? "Ship is always the last step" : "Drag to move it").accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(s.station.name).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg)
                Text(note(s)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
            }
            Spacer(minLength: 8)
            ForEach(s.station.allows, id: \.self) { CapabilityChip(capability: $0) }
            if s.asks { FactoryAsksChip() }
            Menu {
                Button("Edit…") { step = s; page = .step }
                if !fixed {
                    Divider()
                    Button("Move Up") { change { $0.move(s.id, by: -1) } }.disabled(!line.canMove(s, by: -1))
                    Button("Move Down") { change { $0.move(s.id, by: 1) } }.disabled(!line.canMove(s, by: 1))
                }
                if line.canRemove(s) {
                    Divider()
                    Button("Remove") {
                        if s.reproduces, !line.withoutReproduce.isEmpty { step = s; page = .takeOut } else { change { $0.remove(s.id) } }
                    }
                }
            } label: {
                Image(systemName: "ellipsis").font(.system(size: 13)).foregroundStyle(Color.dsFg2).frame(width: 22, height: 22).contentShape(Rectangle())
            }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
            .accessibilityLabel("Options for \(s.station.name)")
        }
        .padding(.horizontal, 14).frame(height: 52)
        .background(target == s.id ? Color.dsAccentSoft : .clear, in: Rectangle())
        .contentShape(Rectangle())
        .modifier(Dragged(id: fixed ? nil : s.id, name: s.station.name))
        .dropDestination(for: String.self) { drops, _ in
            target = nil
            guard let text = drops.first, text.hasPrefix(Dragged.mark), let id = UUID(uuidString: String(text.dropFirst(Dragged.mark.count))) else { return false }
            change { $0.move(id, onto: s.id) }
            return true
        } isTargeted: { on in
            if on { target = s.id } else if target == s.id { target = nil }
        }
    }

    private func note(_ s: FactoryLineDraft.Step) -> String {
        switch s.kind {
        case .specify: "\(s.station.does) · always before the first change"
        case .ship: "\(s.station.does) · always last"
        default: s.reproduces ? "\(s.station.does) · Piopio proves it fails" : s.station.does
        }
    }

    private struct Dragged: ViewModifier {
        static let mark = "piopio-step:"
        let id: UUID?
        let name: String

        func body(content: Content) -> some View {
            if let id {
                content.draggable(Dragged.mark + id.uuidString) {
                    Text(name).font(.system(size: 13, weight: .medium)).padding(.horizontal, 12).padding(.vertical, 8)
                        .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
            } else { content }
        }
    }

    private func warning(_ text: String) -> some View {
        Text(text).font(.system(size: 12)).foregroundStyle(Color.dsWaitingText).fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.leading, 38).padding(.trailing, 14).padding(.vertical, 7)
            .background(Color.dsWaitingTint, in: Rectangle())
    }

    private func problem(_ text: String) -> some View {
        Text(text).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
    }

    private func field(_ title: String, text: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            TextField(title, text: text).textFieldStyle(.plain).labelsHidden().font(.system(size: 13))
                .padding(.horizontal, 10).frame(height: 30)
                .background(Color.dsField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
    }

    // MARK: A step

    @ViewBuilder private func stepEditor(_ s: FactoryLineDraft.Step) -> some View {
        Text(self.line?.steps.first { $0.id == s.id }?.station.name ?? s.station.name).font(.system(size: 15, weight: .semibold))
        field("Name", text: Binding(get: { step?.station.name ?? "" }, set: { step?.station.name = $0 }))
        if s.station.code {
            Text(s.kind == .check ? "It runs the project's check and the brief's commands. No model takes part, so it has no instructions." : "It pushes the branch and opens the draft pull request. No model takes part, so it has no instructions.")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Text("Instructions").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                TextEditor(text: Binding(get: { step?.station.instructions ?? "" }, set: { step?.station.instructions = $0 }))
                    .font(.system(size: 12.5, design: .monospaced)).scrollContentBackground(.hidden).padding(8)
                    .background(Color.dsField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .frame(height: 300)
            }
        }
        if s.mayAsk {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Ask me before going on").font(.system(size: 13))
                    Text("You approve its note, or edit it").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
                Spacer()
                Toggle("Ask me before going on", isOn: Binding(get: { step?.station.gate == true }, set: { step?.station.gate = $0 ? true : nil }))
                    .toggleStyle(.switch).controlSize(.small).labelsHidden()
            }
        }
        HStack {
            Spacer()
            Button("Cancel") { page = .line }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
            Button("Done") {
                if let step { change { $0.update(step) } }
                page = .line
            }
            .buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.return, modifiers: .command)
            .disabled(blank(s.station.name) || (!s.station.code && blank(s.station.instructions)))
        }
    }

    private func blank(_ text: String) -> Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    // MARK: Taking Reproduce out

    @ViewBuilder private func takeOut(_ line: FactoryLineDraft) -> some View {
        let name = step?.station.name ?? "Reproduce"
        let paired = line.withoutReproduce
        VStack(alignment: .leading, spacing: 4) {
            Text("Remove \(name)?").font(.system(size: 15, weight: .semibold))
            Text("Nothing will prove the bug before it's fixed. \(paired.map(\.step.station.name).formatted(.list(type: .and))) \(paired.count == 1 ? "was" : "were") written to work with it\(paired.contains(where: \.edited) ? "." : ", so \(paired.count == 1 ? "it goes" : "they go") back to the general instructions.")")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
        VStack(spacing: 0) {
            ForEach(Array(paired.enumerated()), id: \.element.id) { i, p in
                if i > 0 { Divider() }
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(p.step.station.name).font(.system(size: 13, weight: .medium))
                        Text(p.edited ? "You edited its instructions, so they stay. They may still mention the test." : "Goes back to the general instructions")
                            .font(.system(size: 12)).foregroundStyle(p.edited ? Color.dsWarn : Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer()
                    if p.edited { Button("Read…") { step = p.step; page = .step }.buttonStyle(PillStyle(compact: true)) }
                }
                .padding(.horizontal, 14).padding(.vertical, 9)
            }
        }
        .settingsRows()
        HStack {
            Spacer()
            Button("Cancel") { page = .line }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
            Button("Remove") {
                if let step { change { $0.remove(step.id) } }
                page = .line
            }
            .buttonStyle(PillStyle(kind: .primary))
        }
    }

    // MARK: Other factories with the same line

    @ViewBuilder private var otherFactories: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Use the new line in these too?").font(.system(size: 15, weight: .semibold))
            Text("Jobs under way finish with the line they started on.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
        }
        VStack(spacing: 0) {
            otherRow(factory.name, "The one you're editing", Toggle(factory.name, isOn: .constant(true)).disabled(true))
            ForEach(others) { o in
                Divider()
                otherRow(o.name, also.contains(o.id) ? "Gets the new line" : "Keeps the old line", Toggle(o.name, isOn: Binding(get: { also.contains(o.id) }, set: { if $0 { also.insert(o.id) } else { also.remove(o.id) } })))
            }
        }
        .settingsRows()
        if let error { problem(error) }
        HStack {
            Spacer()
            Button("Back") { page = .line }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction).disabled(saving)
            Button(saving ? "Saving…" : "Save") { save() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction).disabled(saving)
        }
    }

    private func otherRow(_ name: String, _ note: String, _ toggle: some View) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(name).font(.system(size: 13, weight: .medium)).lineLimit(1)
                Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            Spacer()
            toggle.toggleStyle(.checkbox).labelsHidden()
        }
        .padding(.horizontal, 14).padding(.vertical, 9)
    }

    // MARK: The engine

    private func change(_ edit: (inout FactoryLineDraft) -> Void) {
        guard var next = line else { return }
        edit(&next)
        line = next
    }

    private func load() async {
        do {
            let got = try await engine.factoryLine(factory.id)
            builtIn = got.builtIn
            others = got.others
            let draft = FactoryLineDraft(got)
            opened = draft
            line = draft
            demo()
        } catch { self.error = error.localizedDescription }
    }

    private func check() async {
        guard let stations = line?.stations else { return }
        do {
            let found = try await engine.checkFactoryLine(stations)
            guard !Task.isCancelled else { return }
            problems = found
            checked = stations
            if page == .line { error = nil }
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }

    private func save() {
        guard let line else { return }
        saving = true
        Task {
            defer { saving = false }
            do {
                try await engine.setFactoryLine(factory.id, name: line.name, stations: line.stations, also: others.map(\.id).filter(also.contains))
                done()
            } catch { self.error = error.localizedDescription }
        }
    }

    /// Captures: PIOPIO_DEMO_FACTORY_LINE=design, broken, step, takeout or others opens the sheet that way. Nothing is saved.
    private func demo() {
        guard DebugAutomation.enabled, let kind = ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_LINE"], let line else { return }
        let part = { (k: FactoryStationKind) in line.parts.first { $0.kind == k && $0.reproduces != true }! }
        switch kind {
        case "design": change { $0.add(part(.research)); $0.add(part(.design)) }
        case "broken": change { l in
            if let c = l.steps.first(where: { $0.kind == .check }), let i = l.steps.first(where: { $0.kind == .implement }) { l.move(c.id, onto: i.id) }
        }
        case "step":
            change { l in step = l.add(part(.design)) }
            page = .step
        case "takeout":
            step = line.steps.first(where: \.reproduces)
            if step != nil { page = .takeOut }
        case "others":
            others = [.init(id: "demo", name: "Issue to PR in eclipse-2027")]
            page = .others
        default: break
        }
    }
}

/// "Asks you", on a step of the line; "May ask", on the brief of one that's Hands-off (SF51).
struct FactoryAsksChip: View {
    var words = "Asks you"
    var body: some View {
        Text(words).font(.system(size: 12)).foregroundStyle(Color.accentColor)
            .padding(.horizontal, 7).frame(height: 20)
            .background(Color.dsAccentSoft, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
            .fixedSize()
    }
}

/// The two texts you may write for a note that waits for you (SF45): the note as you want it, or what should change.
@MainActor enum FactoryNoteSheets {
    static func edit(_ station: String, text: String, done: @escaping (String?) -> Void) -> FactoryTextSheet {
        FactoryTextSheet(title: "Edit \(station)'s note", note: "The steps after read it as you leave it here.", action: "Approve", text: text, monospaced: true, done: done)
    }

    static func sendBack(_ station: String, done: @escaping (String?) -> Void) -> FactoryTextSheet {
        FactoryTextSheet(title: "Send back", note: "\(station) gets your words and writes its note again. Then it asks you again.", action: "Send Back", done: done)
    }
}
