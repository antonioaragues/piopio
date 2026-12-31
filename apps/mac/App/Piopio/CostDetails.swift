import PiopioKit
import SwiftUI

/// Conversation estimates and provider-key billing have different scopes and must never be added together.
struct CostDetails: View {
    let engine: EngineController
    var thread: ThreadModel?
    @State private var extra: ExtraCostSummary?
    @State private var error: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(thread == nil ? "Piopio request costs" : "Cost estimate").font(.headline)
            if let thread {
                let own = thread.state?.usage.costUsd ?? 0
                LabeledContent("Conversation model estimate", value: money(own))
                // A coordinator's threads, each its own conversation (docs/spec/61 §6).
                if let threads = engine.coordinatorThreadsCost(thread.ref.id) {
                    LabeledContent("Its threads (\(threads.count))", value: money(threads.usd))
                    LabeledContent("In all", value: money(own + threads.usd))
                    Text("Each thread as of the end of its latest turn. A thread moved out of the coordinator stops counting here.").font(.caption)
                }
                Text("Includes model usage reported in this conversation. Subagent costs may already be included.").font(.caption)
            }
            if let extra {
                LabeledContent("Additional requests", value: money(extra.knownUsd))
                ForEach(extra.breakdown) { row in
                    LabeledContent(row.kind == "web_search" ? "Web search (\(row.calls))" : row.kind == "embeddings" ? "Memory search (\(row.calls))" : row.kind == "image" ? "Images (\(row.calls))" : "Utility requests (\(row.calls))", value: money(row.knownUsd))
                }
                if extra.unknownCalls > 0 { Text("Cost unavailable for \(extra.unknownCalls) request(s). They are excluded from these amounts.").foregroundStyle(Color.dsAmber) }
                if thread != nil { Text("Additional requests cover this whole conversation or agent, including its branches. Utility work without a conversation belongs to Piopio's app total.") }
                else { Text("Additional requests across Piopio since tracking began. Conversation model estimates are shown in each conversation.") }
            } else if let error { Text(error).foregroundStyle(Color.dsFg2) }
            else { ProgressView().controlSize(.small) }
            Divider()
            Text("Provider billing is authoritative. OpenRouter key totals can include other apps and exclude other providers. Missing or subscription pricing is not a promise of zero cost.")
                .font(.caption).foregroundStyle(Color.dsFg2)
            Button("Spend in Overview ›") { OverviewTab.spend.open() }
                .buttonStyle(.plain).foregroundStyle(Color.dsLink)
        }
        .font(.system(size: 12)).padding(18).frame(width: 340)
        .task {
            do {
                guard let client = engine.client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Connect to the engine to view costs.") }
                extra = try await client.call("usage.extras", ExtraCostParams(ref: thread?.ref), as: ExtraCostSummary.self)
            } catch { self.error = error.localizedDescription }
        }
    }
    private func money(_ value: Double) -> String { String(format: "$%.4f", value) }
}
