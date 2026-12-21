import Foundation

/// Settings › Cloud's diagram, "What runs where" (docs/spec/30 §3.4): this Mac, the one place connected (33 PS6) and
/// what agents there can use, now or with this Mac off. Everything it says is decided here, so tests hold it to:
///
/// - It never claims what Piopio doesn't know. A place that can't be reached has agents that *may* be working, and its
///   status lists none, so they come from this Mac's own list (`moved`).
/// - It draws only what agents there can use. Something not signed in, or not asked about, is left out: asking a
///   Cloudflare build machine about GitHub starts a container, which is billed.
/// - "With this Mac off" is a preview. A Mac that's off can't show it.
public struct CloudDiagram: Equatable, Sendable {
    public struct Agent: Equatable, Sendable, Identifiable {
        public var id: String
        public var name: String
        public var avatar: String?
        public init(id: String, name: String, avatar: String? = nil) { self.id = id; self.name = name; self.avatar = avatar }
    }

    /// A line: working, waiting (nothing goes through now) or broken.
    public enum Wire: Equatable, Sendable { case on, waits, broken }
    /// The part of the page a box leads to.
    public enum Row: String, Hashable, Sendable { case place, macApps, apps, github }

    public enum State: Equatable, Sendable {
        case running, unreachable
        /// It answers, but its agents can't work yet (it has no model key); the page says what it needs.
        case needsSetup
    }

    public struct Use: Equatable, Sendable, Identifiable {
        public enum Kind: String, Sendable { case model, apps, github }
        public var kind: Kind
        public var title: String
        public var wire: Wire
        public var row: Row
        public var id: Kind { kind }
    }

    public struct Place: Equatable, Sendable {
        public var isServer: Bool
        public var title: String
        public var state: State
        public var agents: [Agent]
        /// This Mac to the place.
        public var link: Wire
        public var linkTitle: String
        /// The Mac Bridge: this Mac's Apple apps, for agents there. Nil without one.
        public var macApps: Wire?
        public var uses: [Use]
    }

    public var macOff: Bool
    /// The agents on this Mac.
    public var here: [Agent]
    /// Nil until a cloud is connected.
    public var place: Place?
    /// What it comes to: the part that matters most, then the rest.
    public var lead: String
    public var rest: String

    /// - Parameters:
    ///   - moved: the agents this Mac knows it moved there, for when the place can't be asked.
    ///   - apps: how many apps are signed in for agents there.
    ///   - github: whether GitHub is known to be signed in there.
    public init(cloud: CloudStatus, here: [Agent], moved: [Agent], apps: Int, github: Bool, macOff: Bool) {
        self.macOff = macOff
        self.here = here
        guard cloud.connected else {
            place = nil
            if macOff {
                lead = "Everything waits."
                rest = here.isEmpty ? "" : "\(Self.names(here)) \(here.count == 1 ? "starts" : "start") again when this Mac wakes."
            } else {
                lead = ""
                rest = here.isEmpty ? "Agents you make run on this Mac, only while it’s awake." : "\(here.count == 1 ? "\(here[0].name) runs" : "Your agents run") on this Mac, only while it’s awake."
            }
            return
        }
        let isServer = cloud.kind == .server
        let title = isServer ? "Your server" : "Cloudflare"
        let there = isServer ? "your server" : "Cloudflare"
        let state: State = cloud.reachable == false ? .unreachable : cloud.error != nil ? .needsSetup : .running
        let agents = state == .unreachable ? moved : cloud.agents.map { Agent(id: $0.id, name: $0.name, avatar: $0.avatar) }
        let down = state == .unreachable
        let through: Wire = down ? .waits : .on

        var uses = [Use(kind: .model, title: "OpenRouter", wire: state == .running ? .on : .waits, row: .place)]
        if apps > 0 { uses.append(Use(kind: .apps, title: apps == 1 ? "1 app" : "\(apps) apps", wire: through, row: .apps)) }
        if github { uses.append(Use(kind: .github, title: "GitHub", wire: through, row: .github)) }

        let macApps: Wire? = cloud.bridge.map { $0 == .connected && !macOff && !down ? .on : .waits }
        place = Place(isServer: isServer, title: title, state: state, agents: agents,
                      link: down ? .broken : macOff ? .waits : .on,
                      linkTitle: down ? "No answer" : macOff ? "Mac off" : "Connected",
                      macApps: macApps, uses: uses)

        let one = agents.count == 1
        let apple = "Calendar, Reminders or Contacts"
        switch state {
        case .unreachable where macOff:
            lead = ""
            rest = "Piopio can’t reach \(there) now, so it can’t say what would keep working."
        case .unreachable:
            lead = "Piopio can’t reach \(there) from this Mac."
            rest = agents.isEmpty ? "" : "\(Self.names(agents)) may still be working there."
        case .needsSetup:
            lead = "\(title) is running, but agents can’t work there yet."
            rest = "What it needs is below."
        case .running where agents.isEmpty:
            lead = macOff ? "Everything waits." : ""
            rest = macOff ? "No agents live on \(there) yet." : "\(title) is ready. No agents live there yet, so they all need this Mac awake."
        case .running where macOff:
            lead = "\(Self.names(agents)) \(one ? "keeps" : "keep") working."
            let waiting = here.isEmpty ? nil : "\(Self.names(here)) \(here.count == 1 ? "waits" : "wait") for this Mac"
            rest = switch (waiting, macApps != nil) {
            case (let waiting?, true): "\(waiting), and so does anything that needs its \(apple)."
            case (let waiting?, false): "\(waiting)."
            case (nil, true): "Anything that needs this Mac’s \(apple) waits for it."
            case (nil, false): ""
            }
        case .running:
            lead = ""
            let runs = "\(Self.names(agents)) \(one ? "runs" : "run") on \(there), also with this Mac off."
            rest = macApps == .on ? "\(runs) \(one ? "It" : "They") can use this Mac’s Calendar, Reminders and Contacts while it’s awake." : runs
        }
    }

    /// "Scout", "Scout and Ledger", "Scout, Ledger and 2 more".
    static func names(_ agents: [Agent]) -> String {
        switch agents.count {
        case 0: ""
        case 1: agents[0].name
        case 2: "\(agents[0].name) and \(agents[1].name)"
        case 3: "\(agents[0].name), \(agents[1].name) and \(agents[2].name)"
        default: "\(agents[0].name), \(agents[1].name) and \(agents.count - 2) more"
        }
    }

    /// The agents a box names, and how many it only counts: three lines at most.
    public static func shown(_ agents: [Agent]) -> (named: [Agent], more: Int) {
        agents.count <= 3 ? (agents, 0) : (Array(agents.prefix(2)), agents.count - 2)
    }
}
