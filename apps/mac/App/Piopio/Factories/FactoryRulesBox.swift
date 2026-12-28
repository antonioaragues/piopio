import PiopioKit
import PiopioTranscript
import SwiftUI

/// Your rules for Review (docs/spec/56 SF54), on Setup: what you look for, for every factory of the project.
struct FactoryRulesBox: View {
    let engine: EngineController
    let factory: Factory
    /// None from a server that can't follow them yet.
    let rules: FactoryRules?
    @State private var open: Opened?

    private struct Opened: Identifiable { var id = UUID(); var rule: FactoryRule? }

    private var reviews: Bool { factory.playbook.stations.contains { $0.kind == .review } }

    private var note: String {
        guard let rules else { return "Your server needs an update to follow your rules. Choose Update in Settings › Cloud." }
        if !reviews { return "This line has no Review, so nothing checks them here." }
        if rules.list.isEmpty && rules.file.isEmpty { return "What you look for in a change, in a line each: “Prices are written with money(), never by hand”. Review checks every job against them." }
        return "For every factory in \(factory.projectName). They're kept in Piopio, so a job can't change them.\(rules.file.isEmpty ? "" : " The ones in REVIEW.md only tell you, since others may have written them.")"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Your rules for Review").font(.system(size: 13, weight: .semibold))
                Spacer()
                if rules != nil { Button("New Rule…") { open = Opened() }.buttonStyle(.link).font(.system(size: 13)) }
            }
            if let rules, !rules.list.isEmpty || !rules.file.isEmpty {
                VStack(spacing: 0) {
                    ForEach(Array(rules.list.enumerated()), id: \.element.id) { i, r in
                        if i > 0 { Divider() }
                        Button { open = Opened(rule: r) } label: { row(r.text, FactoryRuleWords.record(r), sends: r.sends == true) }.buttonStyle(.plain).accessibilityHint("Edits this rule")
                    }
                    ForEach(Array(rules.file.enumerated()), id: \.offset) { i, text in
                        if i > 0 || !rules.list.isEmpty { Divider() }
                        row(text, "From REVIEW.md in the repository", sends: false)
                    }
                }
                .settingsRows()
            }
            Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
        .id("rules")
        .sheet(item: $open) { o in FactoryRuleSheet(engine: engine, factory: factory, rule: o.rule) { open = nil } }
        // Captures: PIOPIO_DEMO_FACTORY_TAB=rule opens the first one.
        .onAppear { if DebugAutomation.enabled, ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"] == "rule" { open = Opened(rule: rules?.list.first) } }
    }

    private func row(_ text: String, _ note: String, sends: Bool) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text.withCode(text, size: 13).fixedSize(horizontal: false, vertical: true)
                Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            ScenarioTag(text: FactoryRuleWords.does(sends: sends))
        }
        .multilineTextAlignment(.leading)
        .padding(.horizontal, 16).padding(.vertical, 10).contentShape(Rectangle())
    }
}

/// A new rule, or one of yours: a line of text, and whether breaking it sends the job back.
struct FactoryRuleSheet: View {
    let engine: EngineController
    let factory: Factory
    let rule: FactoryRule?
    /// One that Look back proposes (SF55), to change before you save it.
    let proposed: FactorySuggestion?
    let done: () -> Void
    @State private var text: String
    @State private var sends: Bool
    @State private var busy = false
    @State private var error: String?

    init(engine: EngineController, factory: Factory, rule: FactoryRule?, proposed: FactorySuggestion? = nil, done: @escaping () -> Void) {
        self.engine = engine
        self.factory = factory
        self.rule = rule
        self.proposed = proposed
        self.done = done
        _text = State(initialValue: rule?.text ?? proposed?.text ?? "")
        _sends = State(initialValue: rule?.sends == true)
    }

    private var blank: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(rule == nil ? "New rule" : "Your rule").font(.system(size: 15, weight: .semibold))
            VStack(alignment: .leading, spacing: 4) {
                Text("What you look for in a change, in one line").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                TextField("", text: $text, prompt: Text("Prices are written with money(), never by hand").foregroundStyle(Color.dsFg3), axis: .vertical)
                    .textFieldStyle(.plain).font(.system(size: 13)).lineLimit(1...4)
                    .padding(.horizontal, 10).padding(.vertical, 7)
                    .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                    .accessibilityLabel("The rule")
            }
            VStack(spacing: 0) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Send the job back").font(.system(size: 13))
                        Text(sends ? "a change that breaks it is fixed before you see it" : "you're told before you merge").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    }
                    Spacer()
                    Toggle("Send the job back", isOn: $sends).toggleStyle(.switch).controlSize(.small).labelsHidden()
                }
                .padding(.horizontal, 16).padding(.vertical, 9)
            }
            .settingsRows()
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true) }
            HStack {
                if let rule { Button("Delete") { act { try await engine.removeFactoryRule(factory.id, rule.id) } }.buttonStyle(PillStyle()).disabled(busy) }
                Spacer()
                Button("Cancel", action: done).buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button("Save") { save() }
                    .buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction).disabled(blank || busy)
            }
        }
        .padding(20)
        .frame(width: 460)
    }

    private func save() {
        act {
            if let proposed { try await engine.saveFactorySuggestion(factory.id, proposed.id, text: text, sends: sends) }
            else { try await engine.setFactoryRule(factory.id, rule: rule?.id, text: text, sends: sends) }
        }
    }

    private func act(_ body: @escaping () async throws -> Void) {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do { try await body(); done() } catch { self.error = error.localizedDescription }
        }
    }
}

/// What Review said of the rules in a finished job: the broken ones with where, and how the rest went.
struct FactoryJobRules: View {
    let rules: [FactoryJobRule]
    var quiet = Color.dsFg2

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(FactoryRuleWords.broken(rules), id: \.id) { r in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    EvidenceMark(result: r.sends == true ? .failed : .unverified)
                    VStack(alignment: .leading, spacing: 2) {
                        Text.withCode(r.text, size: 13).foregroundStyle(Color.dsFg)
                        Text(FactoryRuleWords.place(r)).font(.system(size: 12)).foregroundStyle(quiet).help(r.path ?? "")
                    }
                    .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                }
            }
            if let rest = FactoryRuleWords.rest(rules) { Text(rest).font(.system(size: 12)).foregroundStyle(quiet).fixedSize(horizontal: false, vertical: true) }
        }
    }
}
