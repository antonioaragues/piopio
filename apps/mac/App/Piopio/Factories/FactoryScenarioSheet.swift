import PiopioKit
import PiopioTranscript
import SwiftUI

/// Your scenarios (docs/spec/56 SF11, SF49), on Setup: checks the agents writing the code never see, run on every job.
struct FactoryScenariosBox: View {
    let engine: EngineController
    let factory: Factory
    let scenarios: [FactoryScenario]
    @State private var open: Opened?

    private struct Opened: Identifiable { var id = UUID(); var scenario: FactoryScenario? }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Scenarios").font(.system(size: 13, weight: .semibold))
                Spacer()
                Button("New Scenario…") { open = Opened() }.buttonStyle(.link).font(.system(size: 13))
            }
            if !scenarios.isEmpty {
                VStack(spacing: 0) {
                    ForEach(Array(scenarios.enumerated()), id: \.element.id) { i, s in
                        if i > 0 { Divider() }
                        Button { open = Opened(scenario: s) } label: { row(s) }.buttonStyle(.plain).accessibilityHint("Edits this scenario")
                    }
                }
                .settingsRows()
            }
            Text(scenarios.isEmpty ? "A check of your own that the agents who write the code never see, so a change made only to pass its own test is caught." : "Check runs them on every job, in a copy of its own. The agents that write the code never see them.")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
        .sheet(item: $open) { o in FactoryScenarioSheet(engine: engine, factory: factory, scenario: o.scenario) { open = nil } }
        // Captures: PIOPIO_DEMO_FACTORY_TAB=scenario opens the first one.
        .onAppear { if DebugAutomation.enabled, ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_TAB"] == "scenario" { open = Opened(scenario: scenarios.first) } }
    }

    private func row(_ s: FactoryScenario) -> some View {
        HStack(spacing: 10) {
            ScenarioTag(text: s.id)
            VStack(alignment: .leading, spacing: 2) {
                Text(s.name).font(.system(size: 13)).fixedSize(horizontal: false, vertical: true)
                Text([FactoryScenarios.note(s, base: engine.factoryBase(factory)), s.tried.map { "tried at \(FactoryWords.time($0.at))" }].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            if s.critical == true { ScenarioTag(text: "Critical") }
        }
        .multilineTextAlignment(.leading)
        .padding(.horizontal, 16).padding(.vertical, 10).contentShape(Rectangle())
    }
}

struct ScenarioTag: View {
    let text: String

    var body: some View {
        Text(text).font(.system(size: 11)).foregroundStyle(Color.dsFg2).padding(.horizontal, 6).frame(height: 18)
            .background(Color.dsChip, in: RoundedRectangle(cornerRadius: 5, style: .continuous)).fixedSize()
    }
}

/// A new scenario, or one of yours: what happens and what should, the check a model writes from it, and how that goes on
/// the base before you keep it.
struct FactoryScenarioSheet: View {
    let engine: EngineController
    let factory: Factory
    let scenario: FactoryScenario?
    /// One that Look back proposes (SF55), to change before you save it.
    let proposed: FactorySuggestion?
    let done: () -> Void
    @State private var happens: String
    @State private var expected: String
    @State private var command: String
    @State private var name: String?
    @State private var critical: Bool
    @State private var tried: FactoryScenarioTry?
    @State private var triedCommand: String
    @State private var busy: Busy?
    @State private var error: String?
    @State private var work: Task<Void, Never>?

    private enum Busy { case writing, trying, saving }

    init(engine: EngineController, factory: Factory, scenario: FactoryScenario?, proposed: FactorySuggestion? = nil, done: @escaping () -> Void) {
        self.engine = engine
        self.factory = factory
        self.scenario = scenario
        self.proposed = proposed
        self.done = done
        _happens = State(initialValue: scenario?.happens ?? proposed?.happens ?? "")
        _expected = State(initialValue: scenario?.expected ?? proposed?.expected ?? "")
        _command = State(initialValue: scenario?.command ?? proposed?.command ?? "")
        _name = State(initialValue: scenario?.name)
        _critical = State(initialValue: scenario.map { $0.critical == true } ?? true)
        _tried = State(initialValue: scenario?.tried)
        _triedCommand = State(initialValue: scenario?.command ?? "")
    }

    private func blank(_ s: String) -> Bool { s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var said: Bool { !blank(happens) && !blank(expected) }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(scenario.map { "Scenario \($0.id)" } ?? "New scenario").font(.system(size: 15, weight: .semibold))
            field("What happens", text: $happens, prompt: "Someone buys three things that add up to exactly 50 €, and checks out")
            field("What should happen · this is what an agent is told if it fails", text: $expected, prompt: "Shipping is free from 50 €, however the cart adds up to it")
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text("How Piopio checks it").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    Spacer()
                    if busy == .writing { ProgressView().controlSize(.mini); Text("Reading the project…").font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
                    else { Button(blank(command) ? "Write It" : "Write It Again") { write() }.buttonStyle(.link).font(.system(size: 13)).disabled(!said || busy != nil).help(said ? "A model reads the project and writes it. It changes nothing" : "Say what happens and what should happen first") }
                }
                TextEditor(text: $command).font(.system(size: 12, design: .monospaced)).scrollContentBackground(.hidden).autocorrectionDisabled()
                    .frame(height: 130).padding(.horizontal, 6).padding(.vertical, 7)
                    .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                    .accessibilityLabel("How Piopio checks it")
            }
            if !blank(command) { result }
            VStack(spacing: 0) {
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Critical").font(.system(size: 13))
                        Text(critical ? "a failure sends the job back" : "a failure is only shown to you").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    }
                    Spacer()
                    Toggle("Critical", isOn: $critical).toggleStyle(.switch).controlSize(.small).labelsHidden()
                }
                .padding(.horizontal, 16).padding(.vertical, 9)
            }
            .settingsRows()
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true) }
            HStack {
                if let scenario { Button("Delete") { remove(scenario) }.buttonStyle(PillStyle()).disabled(busy != nil) }
                Spacer()
                Button("Cancel") { work?.cancel(); done() }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button("Save") { save() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction).disabled(!said || blank(command) || busy != nil)
            }
        }
        .padding(20)
        .frame(width: 520)
    }

    private func field(_ title: String, text: Binding<String>, prompt: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            TextField("", text: text, prompt: Text(prompt).foregroundStyle(Color.dsFg3), axis: .vertical)
                .textFieldStyle(.plain).font(.system(size: 13)).lineLimit(1...4)
                .padding(.horizontal, 10).padding(.vertical, 7)
                .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                .accessibilityLabel(title)
        }
    }

    private var result: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            if busy == .trying {
                ProgressView().controlSize(.mini).frame(width: 14)
                Text("Running it on \(engine.factoryBase(factory))…").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            } else if let tried, triedCommand == command {
                let r = FactoryScenarios.result(tried, base: engine.factoryBase(factory))
                EvidenceMark(result: tried.result == .passed ? .passed : tried.result == .failed ? .failed : .unverified)
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.title).font(.system(size: 13))
                    Text(r.note).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(3).textSelection(.enabled).help(tried.output)
                }
            } else {
                Text("Not tried yet").font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.leading, 24)
            }
            Spacer()
            if busy != .trying { Button(tried != nil && triedCommand == command ? "Try Again" : "Try It") { run() }.buttonStyle(.link).font(.system(size: 13)).disabled(busy != nil) }
        }
    }

    private func start(_ what: Busy, _ body: @escaping () async throws -> Void) {
        busy = what
        error = nil
        work = Task {
            do { try await body() } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
            busy = nil
        }
    }

    private func write() {
        start(.writing) {
            let made = try await engine.writeFactoryScenario(factory.id, happens: happens, expected: expected)
            guard !Task.isCancelled else { return }
            command = made.command
            name = made.name
            // What it does before you keep it.
            busy = .trying
            try await attempt()
        }
    }

    private func run() { start(.trying) { try await attempt() } }

    private func attempt() async throws {
        let mine = command
        let t = try await engine.tryFactoryScenario(factory.id, command: mine)
        guard !Task.isCancelled else { return }
        tried = t
        triedCommand = mine
    }

    private func save() {
        start(.saving) {
            if let proposed {
                try await engine.saveFactorySuggestion(factory.id, proposed.id, scenario: .init(happens: happens, expected: expected, command: command, critical: critical))
                return done()
            }
            // A name says what the words said: other words, another name.
            let same = scenario.map { $0.happens == happens && $0.expected == expected } ?? true
            try await engine.setFactoryScenario(factory.id, scenario: scenario?.id, name: same || name != scenario?.name ? name : nil, happens: happens, expected: expected, command: command, critical: critical)
            done()
        }
    }

    private func remove(_ s: FactoryScenario) {
        start(.saving) {
            try await engine.removeFactoryScenario(factory.id, s.id)
            done()
        }
    }
}
