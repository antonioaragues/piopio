import PiopioKit
import SwiftUI

/// "What runs where", at the top of Settings › Cloud (docs/spec/30 §3.4, docs/design/cloud/Diagram.html): this Mac, the
/// place connected with its agents, and what they can use. What it says and which lines work come from `CloudDiagram`;
/// this only draws it. A box leads to its row below.
struct CloudDiagramCard: View {
    let cloud: CloudStatus
    let here: [CloudDiagram.Agent]
    let moved: [CloudDiagram.Agent]
    let apps: Int
    let github: Bool
    let open: (CloudDiagram.Row) -> Void
    @State private var macOff = DebugAutomation.enabled && ProcessInfo.processInfo.environment["PIOPIO_DEMO_CLOUD_DIAGRAM"]?.hasSuffix("-off") == true

    private static let height: CGFloat = 152
    /// Where the two lines between this Mac and the place run, from the top of the boxes.
    private static let linkY: CGFloat = 42
    private static let appsY: CGFloat = 110
    private static let useHeight: CGFloat = 34
    private static let useGap: CGFloat = 11

    var body: some View {
        let diagram = CloudDiagram(cloud: cloud, here: here, moved: moved, apps: apps, github: github, macOff: macOff)
        ListCard {
            HStack {
                Text("What runs where").font(.system(size: 13, weight: .semibold))
                Spacer()
                NeutralSegmented(selection: $macOff, options: [(value: false, title: "Now"), (value: true, title: "With this Mac off")])
                    .frame(width: 230)
                    .accessibilityLabel("Show what runs")
            }
            .padding(.horizontal, 14).padding(.top, 11)
            HStack(alignment: .top, spacing: 0) {
                mac(diagram)
                if let place = diagram.place {
                    links(place)
                    box(place, diagram)
                    fan(place.uses)
                    uses(place)
                } else {
                    WireLine(points: [Self.height / 2]).stroke(Color.dsFg3.opacity(0.6), style: Self.dashed).frame(width: 90, height: Self.height).accessibilityHidden(true)
                    nothingYet
                    Spacer(minLength: 0)
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 18)
            Rectangle().fill(Color.dsLine).frame(height: 0.5)
            Text("\(Text(diagram.lead).fontWeight(.semibold).foregroundStyle(Color.dsFg))\(diagram.lead.isEmpty || diagram.rest.isEmpty ? "" : " ")\(diagram.rest)")
                .foregroundStyle(Color.dsFg2)
                .font(.system(size: 12.5))
                // Room for two lines, so the page doesn't move when the preview changes.
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, minHeight: 32, alignment: .topLeading)
                .padding(.horizontal, 14).padding(.vertical, 11)
        }
    }

    // MARK: Boxes

    private func mac(_ diagram: CloudDiagram) -> some View {
        node(symbol: "laptopcomputer", title: "This Mac", dot: diagram.macOff ? .dsFg3 : .dsGreen, state: diagram.macOff ? "Off" : "Awake",
             agents: diagram.here, note: diagram.macOff ? "waits" : nil, empty: "No agents here", dim: diagram.macOff)
            .frame(minWidth: 132, maxWidth: 156)
            .accessibilityElement(children: .combine)
    }

    private func box(_ place: CloudDiagram.Place, _ diagram: CloudDiagram) -> some View {
        let down = place.state == .unreachable
        return Button { open(.place) } label: {
            node(symbol: place.isServer ? "server.rack" : "cloud", title: place.title,
                 dot: down ? .dsRed : place.state == .needsSetup ? .dsWarn : .dsGreen,
                 state: down ? "Can’t reach it" : place.state == .needsSetup ? "Needs setup" : "Running",
                 agents: place.agents, note: down ? "unknown" : nil, empty: down ? "Agents unknown" : "No agents yet", dim: down)
        }
        .buttonStyle(.plain)
        .frame(minWidth: 150, maxWidth: 172)
        .help("Show it below")
    }

    private func node(symbol: String, title: String, dot: Color, state: String, agents: [CloudDiagram.Agent], note: String?, empty: String, dim: Bool) -> some View {
        let list = CloudDiagram.shown(agents)
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 7) {
                Image(systemName: symbol).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).frame(width: 17)
                Text(title).font(.system(size: 13, weight: .semibold)).lineLimit(1)
            }
            HStack(spacing: 5) {
                Circle().fill(dot).frame(width: 6, height: 6)
                Text(state).font(.system(size: 11.5)).foregroundStyle(Color.dsFg2)
            }
            .padding(.top, 3)
            Rectangle().fill(Color.dsLine).frame(height: 0.5).padding(.vertical, 9)
            VStack(alignment: .leading, spacing: 5) {
                ForEach(list.named) { agent in
                    HStack(spacing: 6) {
                        AvatarGlyph(avatar: agent.avatar ?? String(agent.name.prefix(1)), size: 12).frame(width: 16)
                        Text(agent.name).font(.system(size: 12)).lineLimit(1)
                        Spacer(minLength: 4)
                        if let note { Text(note).font(.system(size: 11)).foregroundStyle(Color.dsFg2).fixedSize() }
                    }
                }
                if list.more > 0 { Text("and \(list.more) more").font(.system(size: 12)).foregroundStyle(Color.dsFg2).padding(.leading, 22) }
                if agents.isEmpty { Text(empty).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            }
            Spacer(minLength: 0)
        }
        .opacity(dim ? 0.5 : 1)
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .topLeading)
        .frame(height: Self.height)
        .background(Color.dsWin, in: shape)
        .overlay(shape.strokeBorder(Color.dsLine, lineWidth: 1))
        .contentShape(shape)
    }

    private var nothingYet: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 7) {
                Image(systemName: "cloud").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).frame(width: 17)
                Text("Nothing here yet").font(.system(size: 13, weight: .semibold))
            }
            Text("Cloudflare, or a server of yours. Agents you move there keep going with this Mac off.")
                .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(12)
        .frame(width: 230, height: Self.height, alignment: .topLeading)
        .overlay(shape.strokeBorder(Color.dsFg3.opacity(0.6), style: Self.dashed))
        .accessibilityElement(children: .combine)
    }

    private func uses(_ place: CloudDiagram.Place) -> some View {
        VStack(spacing: Self.useGap) {
            ForEach(place.uses) { use in
                Button { open(use.row) } label: {
                    HStack(spacing: 6) {
                        Image(systemName: symbol(use.kind)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).frame(width: 16)
                        Text(use.title).font(.system(size: 12)).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .opacity(use.wire == .on ? 1 : 0.5)
                    .padding(.horizontal, 10)
                    .frame(height: Self.useHeight)
                    .background(Color.dsWin, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Show it below")
            }
        }
        .frame(width: 122, height: Self.height)
    }

    private func symbol(_ kind: CloudDiagram.Use.Kind) -> String {
        switch kind {
        case .model: "sparkles"
        case .apps: "square.grid.2x2"
        case .github: "arrow.triangle.branch"
        }
    }

    // MARK: Lines

    private func links(_ place: CloudDiagram.Place) -> some View {
        ZStack(alignment: .top) {
            wire(WireLine(points: [Self.linkY]), place.link)
            tag(place.linkTitle, y: Self.linkY)
            if let macApps = place.macApps {
                wire(WireLine(points: [Self.appsY]), macApps)
                Button { open(.macApps) } label: { tagText("Mac’s apps") }.buttonStyle(.plain).help("Show it below")
                    .frame(height: 20).offset(y: Self.appsY - 10)
                    .accessibilityLabel(macApps == .on ? "Mac’s apps, reachable" : "Mac’s apps, not reachable")
            }
        }
        .frame(minWidth: 78, maxWidth: .infinity).frame(height: Self.height)
    }

    /// From the place to each thing its agents use.
    private func fan(_ uses: [CloudDiagram.Use]) -> some View {
        let total = CGFloat(uses.count) * Self.useHeight + CGFloat(uses.count - 1) * Self.useGap
        return ZStack {
            ForEach(Array(uses.enumerated()), id: \.element.id) { i, use in
                wire(WireFan(to: (Self.height - total) / 2 + Self.useHeight / 2 + CGFloat(i) * (Self.useHeight + Self.useGap)), use.wire)
            }
        }
        .frame(width: 36, height: Self.height)
    }

    private func wire(_ line: some Shape, _ state: CloudDiagram.Wire) -> some View {
        let color: Color = switch state { case .on: .dsGreen; case .waits: .dsFg3.opacity(0.6); case .broken: .dsRed }
        return line.stroke(color, style: state == .on ? StrokeStyle(lineWidth: 1.5) : Self.dashed).accessibilityHidden(true)
    }

    private func tag(_ text: String, y: CGFloat) -> some View { tagText(text).frame(height: 20).offset(y: y - 10) }

    private func tagText(_ text: String) -> some View {
        Text(text).font(.system(size: 11)).foregroundStyle(Color.dsFg2).fixedSize().padding(.horizontal, 5).background(Color.dsCard)
    }

    private static let dashed = StrokeStyle(lineWidth: 1.5, dash: [4, 4])
    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 10, style: .continuous) }
}

/// PIOPIO_DEMO_CLOUD_DIAGRAM=server|worker|down|setup|many|none, each also with `-off` (captures): Settings › Cloud as
/// that place would show it, with made-up agents and no server.
@MainActor enum CloudDiagramDemo {
    static let name: String? = DebugAutomation.enabled ? ProcessInfo.processInfo.environment["PIOPIO_DEMO_CLOUD_DIAGRAM"]?.replacingOccurrences(of: "-off", with: "") : nil

    static let here = [CloudDiagram.Agent(id: "demo-nico", name: "Nico", avatar: "🧰")]
    static let there = [CloudDiagram.Agent(id: "demo-scout", name: "Scout", avatar: "🦉"), CloudDiagram.Agent(id: "demo-ledger", name: "Ledger", avatar: "📒")]

    static var apps: Int { name == "worker" ? 3 : 0 }
    static var gitHub: Bool { name != "setup" }

    static var cloud: CloudStatus? {
        guard let name else { return nil }
        if name == "none" { return CloudStatus(connected: false, agents: []) }
        let agents = name == "many" ? there + ["Rita", "Coach"].map { CloudDiagram.Agent(id: "demo-\($0)", name: $0) } : there
        return CloudStatus(connected: true, url: name == "worker" ? "https://piopio.example.workers.dev" : "https://192.0.2.10", reachable: name != "down", version: "0.1.0",
                           error: name == "down" ? "The server didn’t answer." : name == "setup" ? "Your server has no OpenRouter key yet." : nil,
                           managed: true, updateAvailable: false, kind: name == "worker" ? .worker : .server,
                           machine: name == "worker" ? nil : .init(provider: .ssh, name: "me@example-vps", system: .linux),
                           bridge: name == "down" ? .off : .connected,
                           agents: name == "down" ? [] : agents.map { .init(id: $0.id, name: $0.name, avatar: $0.avatar, deployedAt: "2026-12-02T10:00:00Z") })
    }
}

/// Straight lines across, at these heights.
private struct WireLine: Shape {
    let points: [CGFloat]
    func path(in rect: CGRect) -> Path {
        Path { path in
            for y in points { path.move(to: CGPoint(x: rect.minX, y: y)); path.addLine(to: CGPoint(x: rect.maxX, y: y)) }
        }
    }
}

/// A curve from the middle of the left edge to this height on the right.
private struct WireFan: Shape {
    let to: CGFloat
    func path(in rect: CGRect) -> Path {
        Path { path in
            path.move(to: CGPoint(x: rect.minX, y: rect.midY))
            path.addCurve(to: CGPoint(x: rect.maxX, y: to), control1: CGPoint(x: rect.midX, y: rect.midY), control2: CGPoint(x: rect.midX, y: to))
        }
    }
}
