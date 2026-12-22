import PiopioKit
import SwiftUI

/// The sidebar footer's "you" (docs/design/overview-way-in round 3, H + I; spec 34 OV11): your name over a line that says
/// what Piopio is doing ("2 running · 14 runs today", counts and never money), and a click that opens a glance at
/// this month with the way into Overview. Lit while Overview is open.
struct FooterMe: View {
    let engine: EngineController
    @Binding var item: SidebarItem
    @State private var glancing = false
    @State private var hovering = false
    /// Agents' and automations' runs today (stats.activity), refreshed as sessions start and stop.
    @State private var runsToday = 0

    private var running: Int {
        (engine.threads + engine.buildSessions).filter { engine.liveStatus[$0.ref.id] == .running }.count
    }
    private var onOverview: Bool { if case .overview = item { return true }; return false }

    var body: some View {
        Button { glancing.toggle() } label: {
            HStack(spacing: 10) {
                Text(String(HomeView.firstName.prefix(1)).uppercased())
                    .font(.system(size: 11, weight: .medium)).foregroundStyle(Color.dsFg2)
                    .frame(width: 26, height: 26)
                    .background(Color.dsChip, in: Circle())
                VStack(alignment: .leading, spacing: 1) {
                    Text(HomeView.firstName).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                    if let line {
                        Text(line).font(.system(size: 11)).foregroundStyle(running > 0 || runsToday > 0 ? Color.dsFg2 : Color.dsFg3)
                            .lineLimit(1).monospacedDigit()
                    }
                }
            }
            .padding(.vertical, 4).padding(.leading, 4).padding(.trailing, 8)
            .background(glancing || onOverview || hovering ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .padding(.leading, -4)
        .help("This month and Overview (⇧⌘O)")
        .accessibilityLabel("\(HomeView.firstName)\(line.map { ", \($0)" } ?? ""). Opens this month at a glance")
        .popover(isPresented: $glancing, arrowEdge: .top) {
            OverviewGlance(engine: engine) { tab in
                glancing = false
                tab.open()
            }
        }
        .task(id: "\(engine.status)·\(running)") { await loadToday() }
        .task {
            // Runs finish while nothing in the app changes (automations, agents in the cloud): look again now and then.
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(120))
                await loadToday()
            }
        }
    }

    /// Where Piopio runs while it's starting or stopped; what it's doing once it's up; nothing when it's quiet.
    private var line: String? {
        switch engine.status {
        case .starting: return "This Mac · starting…"
        case .failed: return "This Mac · engine stopped"
        case .ready:
            let parts = [running > 0 ? "\(running) running" : nil, runsToday > 0 ? "\(runsToday) \(runsToday == 1 ? "run" : "runs") today" : nil].compactMap { $0 }
            return parts.isEmpty ? nil : parts.joined(separator: " · ")
        }
    }

    private func loadToday() async {
        guard engine.status == .ready, let client = engine.client,
              let a = try? await client.call("stats.activity", ActivityParams(range: .today), as: ActivityResult.self) else { return }
        runsToday = OverviewGlance.runs(a)
    }
}

/// This month at a glance (round 3, I): what Piopio cost and where it's heading, how many conversations and runs, the
/// month's days as small blue bars, and "Open Overview". Each number opens its tab.
struct OverviewGlance: View {
    let engine: EngineController
    let open: (OverviewTab) -> Void
    @State private var spend: SpendResult?
    @State private var activity: ActivityResult?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text("This month").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
                Spacer()
                Text("This Mac").font(.system(size: 11)).foregroundStyle(Color.dsFg2)
            }
            HStack(alignment: .top, spacing: 8) {
                cell(spend.map { MainSidebar.money($0.knownUsd) }, forecast, tab: .spend)
                cell(activity.map { "\(Self.conversations($0))" }, "conversations", tab: .activity)
                cell(activity.map { "\(Self.runs($0))" }, "runs", tab: .activity)
            }
            spark.frame(height: 28)
            Divider()
            Button { open(.spend) } label: {
                HStack {
                    Text("Open Overview")
                    Spacer()
                    Text("⇧⌘O").foregroundStyle(Color.dsFg3)
                    Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.dsFg3)
                }
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .padding(14)
        .frame(width: 290)
        .task { await load() }
    }

    private var forecast: String {
        guard let f = spend?.forecastUsd, f > (spend?.knownUsd ?? 0) else { return "spent" }
        return "on track for \(MainSidebar.money(f))"
    }

    private func cell(_ value: String?, _ label: String, tab: OverviewTab) -> some View {
        Button { open(tab) } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(value ?? "–").font(.system(size: 17, weight: .semibold)).foregroundStyle(Color.dsFg).monospacedDigit()
                Text(label).font(.system(size: 11)).foregroundStyle(Color.dsFg2).lineLimit(2).fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help("Open Overview › \(tab.title)")
    }

    /// The month so far, a bar a day in Overview's amount scale (OV8); empty days keep a hairline so the month reads.
    private var spark: some View {
        let days = spendDays
        let peak = max(days.map(\.usd).max() ?? 0, 0.0001)
        return HStack(alignment: .bottom, spacing: 2) {
            ForEach(days, id: \.key) { d in
                RoundedRectangle(cornerRadius: 1.5, style: .continuous)
                    .fill(d.usd > 0 ? DataColor.amount(d.usd / peak) : DataColor.seq[0])
                    .frame(maxWidth: .infinity)
                    .frame(height: d.usd > 0 ? max(3, 28 * d.usd / peak) : 2)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        .accessibilityHidden(true)
    }

    private var spendDays: [(key: String, usd: Double)] {
        guard let s = spend else { return [] }
        let today = OverviewPage.dayKey(Date())
        let byDay = Dictionary(s.days.map { ($0.day, $0.macUsd + $0.cloudUsd) }, uniquingKeysWith: +)
        return OverviewPage.keys(s).filter { $0 <= today }.map { ($0, byDay[$0] ?? 0) }
    }

    private func load() async {
        guard let client = engine.client else { return }
        async let s = try? client.call("stats.spend", SpendParams(range: .month, groupBy: .what), as: SpendResult.self)
        async let a = try? client.call("stats.activity", ActivityParams(range: .month), as: ActivityResult.self)
        spend = await s
        activity = await a
    }

    private static func value(_ a: ActivityResult, _ id: String) -> Int {
        Int(a.groups.flatMap(\.rows).first { $0.id == id }?.value ?? 0)
    }
    /// Agents' runs plus automations' runs (Activity's Agents › Runs and Automations › Runs).
    static func runs(_ a: ActivityResult) -> Int { value(a, "agentRuns") + value(a, "autoRuns") }
    /// Conversations and Build sessions you started.
    static func conversations(_ a: ActivityResult) -> Int { value(a, "started") + value(a, "buildSessions") }
}
