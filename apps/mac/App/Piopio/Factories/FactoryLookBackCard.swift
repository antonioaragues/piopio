import PiopioKit
import PiopioTranscript
import SwiftUI

/// What the factory learned from what you put right (docs/spec/56 SF55), on Line under Needs you: each suggestion with
/// the jobs it comes from, to save, change or dismiss. Nothing changes until you save it.
struct FactoryLookBackCard: View {
    let engine: EngineController
    let factory: Factory
    let back: FactoryLookBack
    let jobs: [FactoryJob]
    @Binding var item: SidebarItem
    /// Where a lesson was written: it only reaches the jobs once it's committed.
    @Binding var kept: String?
    @State private var editing: FactorySuggestion?
    @State private var busy: Set<String> = []
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                StatusDot(status: .waiting)
                VStack(alignment: .leading, spacing: 3) {
                    Text(FactoryLookBackWords.title(back)).font(.system(size: 13, weight: .semibold))
                    Text("From what you corrected, sent back or reverted. Nothing changes until you save it.").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 12)
                if back.usd > 0 { Text(FactoryWords.usd(back.usd)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).help("What looking back cost. It counts in the day's budget") }
            }
            .padding(.horizontal, 18).padding(.vertical, 13)
            ForEach(back.list) { s in
                Divider()
                row(s)
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 18).padding(.bottom, 12) }
        }
        .settingsRows()
        .sheet(item: $editing) { s in edit(s) }
        // Captures: PIOPIO_DEMO_FACTORY_ROW=suggestion opens the first one.
        .onAppear { if DebugAutomation.enabled, ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_ROW"] == "suggestion" { editing = back.list.first } }
    }

    private func row(_ s: FactorySuggestion) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(FactoryLookBackWords.kind(s)).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            Text.withCode(s.text, size: 13).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            if let why = FactoryLookBackWords.why(s, base: engine.factoryBase(factory)) { Text(why).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
            HStack(alignment: .center, spacing: 8) {
                sources(s)
                Spacer(minLength: 12)
                Button("Dismiss") { act(s) { try await engine.dismissFactorySuggestion(factory.id, s.id) } }.buttonStyle(PillStyle(compact: true)).help("It isn't suggested again")
                Button("Edit…") { editing = s }.buttonStyle(PillStyle(kind: .toolbar, compact: true))
                if let save = FactoryLookBackWords.save(s) { Button(save) { act(s) { kept = try await engine.saveFactorySuggestion(factory.id, s.id) } }.buttonStyle(PillStyle(kind: .primary, compact: true)) }
            }
        }
        .padding(.horizontal, 18).padding(.vertical, 12)
        .disabled(busy.contains(s.id))
    }

    /// "From #402 your send back · #411 your brief", each opening its job.
    private func sources(_ s: FactorySuggestion) -> some View {
        HStack(spacing: 6) {
            Text("From").foregroundStyle(Color.dsFg2)
            ForEach(Array(s.from.prefix(3).enumerated()), id: \.offset) { i, f in
                if i > 0 { Text("·").foregroundStyle(Color.dsFg2) }
                if let job = jobs.first(where: { $0.id == f.job }) {
                    Button(job.item.issue.map { "#\($0.number)" } ?? job.item.title) { item = .factoryJob(job.id) }.buttonStyle(.link).lineLimit(1).help(job.item.title)
                }
                Text(FactoryLookBackWords.did(f.what)).foregroundStyle(Color.dsFg2).lineLimit(1)
            }
            if s.from.count > 3 { Text("and \(s.from.count - 3) more").foregroundStyle(Color.dsFg2) }
        }
        .font(.system(size: 12))
    }

    @ViewBuilder private func edit(_ s: FactorySuggestion) -> some View {
        switch s.kind {
        case .rule: FactoryRuleSheet(engine: engine, factory: factory, rule: nil, proposed: s) { editing = nil }
        case .scenario: FactoryScenarioSheet(engine: engine, factory: factory, scenario: nil, proposed: s) { editing = nil }
        case .test:
            FactoryTextSheet(title: "A test for the queue", note: "The first line is the item's title, and the rest what the job is asked.", action: "Add to Queue", text: FactoryLookBackWords.text(s)) { text in
                editing = nil
                guard let text else { return }
                let i = FactoryLookBackWords.item(text)
                act(s) { kept = try await engine.saveFactorySuggestion(factory.id, s.id, text: i.title, body: i.body) }
            }
        case .lesson, .instructions:
            FactoryTextSheet(title: s.kind == .lesson ? "A lesson for the project" : FactoryLookBackWords.kind(s), note: s.kind == .lesson ? "One line, added to what every agent in this project reads." : "It's added at the end of the step's instructions, for new jobs.", action: "Save", text: s.text) { text in
                editing = nil
                if let text { act(s) { kept = try await engine.saveFactorySuggestion(factory.id, s.id, text: text) } }
            }
        }
    }

    private func act(_ s: FactorySuggestion, _ work: @escaping () async throws -> Void) {
        busy.insert(s.id)
        error = nil
        Task {
            defer { busy.remove(s.id) }
            do { try await work() } catch { self.error = error.localizedDescription }
        }
    }
}
