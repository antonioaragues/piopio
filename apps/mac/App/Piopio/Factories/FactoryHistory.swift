import PiopioKit
import SwiftUI

/// History (docs/spec/56 §5.2, SF24): the jobs that ended, newest first, by week. Each says how it ended (shipped, with
/// its pull request and who merged it; declined, cancelled or failed, with why), and what it took: from coming in to
/// ending, returns, cost and your minutes. The figures on top come with FA-4.
struct FactoryHistoryView: View {
    let engine: EngineController
    let detail: FactoriesGetResult
    @Binding var tab: FactoryTab
    @Binding var item: SidebarItem
    @State private var error: String?

    private struct Week: Identifiable {
        let title: String
        let jobs: [FactoryJob]
        var id: String { title }
    }

    private var weeks: [Week] {
        let ended = detail.jobs.filter(FactoryWords.finished).sorted { ($0.endedAt ?? $0.updatedAt) > ($1.endedAt ?? $1.updatedAt) }
        let thisWeek = FactoryWords.monday()
        let lastWeek = Calendar.current.date(byAdding: .day, value: -7, to: thisWeek) ?? thisWeek
        let at = { (j: FactoryJob) in FactoryWords.parse(j.endedAt ?? j.updatedAt) ?? .distantPast }
        return [
            Week(title: "This week", jobs: ended.filter { at($0) >= thisWeek }),
            Week(title: "Last week", jobs: ended.filter { at($0) >= lastWeek && at($0) < thisWeek }),
            Week(title: "Earlier", jobs: ended.filter { at($0) < lastWeek }),
        ].filter { !$0.jobs.isEmpty }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            FactoryTitleRow(factory: detail.factory, tab: $tab) { EmptyView() }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true) }
            if weeks.isEmpty {
                Text("Nothing has finished yet. Shipped, declined, cancelled and failed jobs stay here, with what each one took.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            }
            ForEach(weeks) { week in
                VStack(alignment: .leading, spacing: 8) {
                    FactorySectionHead(title: week.title, note: count(week.jobs))
                    VStack(spacing: 0) {
                        columns
                        ForEach(week.jobs) { job in
                            Divider().padding(.leading, 14)
                            row(job)
                        }
                    }
                    .settingsRows()
                }
            }
        }
    }

    /// "6 shipped · 1 cancelled".
    private func count(_ jobs: [FactoryJob]) -> String {
        let idle = jobs.count { $0.nothing == true }
        let whole = jobs.count { $0.initiative?.approved == true }
        return ([(FactoryJobStatus.shipped, "shipped"), (.declined, "declined"), (.cancelled, "cancelled"), (.failed, "failed")]
            .map { s, word in (jobs.count { $0.status == s && $0.nothing != true && $0.initiative?.approved != true }, word) } + [(idle, "with nothing to do"), (whole, whole == 1 ? "initiative" : "initiatives")]).filter { $0.0 > 0 }.map { "\($0.0) \($0.1)" }.joined(separator: " · ")
    }

    private var columns: some View {
        HStack(spacing: 0) {
            Text("Job").frame(maxWidth: .infinity, alignment: .leading)
            figures("Took", "Returns", "Cost", "You").foregroundStyle(Color.dsFg3)
        }
        .font(.system(size: 12)).foregroundStyle(Color.dsFg3)
        .padding(.horizontal, 14).frame(height: 30)
        .accessibilityHidden(true)
    }

    private func figures(_ took: String, _ returns: String, _ cost: String, _ you: String) -> some View {
        HStack(spacing: 0) {
            Text(took).frame(width: 82, alignment: .trailing).help("From coming in to ending")
            Text(returns).frame(width: 66, alignment: .trailing).help("Times Check, Review or CI sent it back")
            Text(cost).frame(width: 66, alignment: .trailing)
            Text(you).frame(width: 66, alignment: .trailing).help("Your time with it in front of you")
        }
        .lineLimit(1).monospacedDigit()
    }

    private func row(_ job: FactoryJob) -> some View {
        let took = FactoryWords.took(job) ?? "–"
        // An initiative's are its jobs' too.
        let you = FactoryYou.words(job.initiative?.youMs ?? job.youMs) ?? "–"
        let cost = FactoryWords.usd(job.initiative?.usd ?? job.usd)
        return Button { item = .factoryJob(job.id) } label: {
            HStack(spacing: 0) {
                VStack(alignment: .leading, spacing: 2) {
                    FactoryIssueTitle(name: job.item.issue?.name, title: job.item.title)
                    HStack(spacing: 5) {
                        Image(systemName: job.status == .shipped ? "checkmark" : job.status == .failed ? "exclamationmark.triangle" : "minus")
                            .font(.system(size: 9, weight: .bold)).foregroundStyle(job.status == .shipped ? Color.dsGreen : job.status == .failed ? Color.dsRed : Color.dsFg3)
                        Text(FactoryWords.ended(job)).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                figures(took, job.initiative == nil ? "\(job.returns)" : "–", cost, you).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            .padding(.horizontal, 14).padding(.vertical, 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(FactoryWords.ended(job))
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel("\(job.item.title). \(FactoryWords.ended(job)). Took \(took), \(job.returns) returns, \(cost), you \(you)")
        .contextMenu {
            if let pr = job.pr, let url = FactoryWords.link(pr.url) { Button("Open Pull Request #\(pr.number)") { NSWorkspace.shared.open(url) } }
            if job.status != .shipped {
                Button("Re-queue") {
                    Task { do { try await engine.requeueFactoryJob(job.id); error = nil } catch { self.error = error.localizedDescription } }
                }
            }
        }
    }
}
