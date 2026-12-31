import AppKit
import Observation
import SwiftUI

// Where Settings opens (docs/spec/45 §3 SR5, SA9): a page and, optionally, a thing inside it. Every link into Settings
// goes through `SettingsLink`, so renaming a page is a compile error, never a link that silently lands on Models.

/// The Settings sidebar (docs/spec/45 §4): four groups, eleven pages (Voice since docs/spec/42 VC1). Backup is a card on This Mac, and Outside agents
/// (docs/spec/41 §7) a page pushed from Permissions, since 2026-12-13 (SR3: thin pages fold into a neighbour).
enum SettingsPage: String, CaseIterable, Identifiable {
    case general = "General"
    case appearance = "Appearance"
    case conversations = "Conversations"
    case models = "Models"
    case memory = "Memory"
    case connectors = "Connectors"
    case tools = "Tools"
    case voice = "Voice"
    case skills = "Skills & extensions"
    case permissions = "Permissions"
    case mac = "This Mac"
    case cloud = "Cloud"

    var id: String { rawValue }

    static let groups: [(title: String?, pages: [SettingsPage])] = [
        (nil, [.general, .appearance, .conversations]),
        ("Thinking", [.models, .memory]),
        ("Abilities", [.connectors, .tools, .voice, .skills, .permissions]),
        ("System", [.mac, .cloud]),
    ]

    /// The sidebar's symbol, in ink like the text (docs/design/grey: nothing gets a color but status).
    var icon: String {
        switch self {
        case .general: "gearshape"
        case .appearance: "paintpalette"
        case .conversations: "bubble.left.and.bubble.right"
        case .models: "sparkles"
        case .memory: "brain.head.profile"
        case .connectors: "app.connected.to.app.below.fill"
        case .tools: "wrench.and.screwdriver"
        case .voice: "mic"
        case .skills: "shippingbox"
        case .permissions: "checkmark.shield"
        case .mac: "laptopcomputer"
        case .cloud: "cloud"
        }
    }

    /// PIOPIO_DEMO_SETTINGS_SECTION (captures): a page's title, or one of the names pages had before spec 45.
    init?(demo: String) {
        switch demo {
        case "Providers": self = .models
        case "Chat": self = .conversations
        case "Approvals": self = .permissions
        case "Engines", "This Mac & cloud", "Backup": self = .mac
        case "Outside agents": self = .permissions
        case "Extensions": self = .skills
        case "MCP servers", "Browser": self = .tools
        case "Git & GitHub": self = .connectors
        default: self.init(rawValue: demo)
        }
    }
}

/// A thing inside a page that a link can open.
enum SettingsTarget: Hashable {
    /// Connectors › an app's account page (the connector's id: "google-calendar"), or GitHub's page.
    case connector(String)
    case gitHub
    /// Tools › the Browser page, the Computer use page, or an MCP server's page (its name).
    case browser
    case computerUse
    case mcpServer(String)
    /// Tools › adding an MCP server (Connectors' "An app that isn't here?").
    case addMcpServer
    /// Skills & extensions › one of its four pages.
    case skillsList, subagents, hooks, packages
    /// Memory › About me.
    case aboutMe
    /// Models › a provider's page (its id): where a refused key or a sign-in is fixed.
    case provider(String)
    /// Permissions › Outside agents: the switch, setup lines and who has access (docs/spec/41 §7).
    case outsideAgents
}

struct SettingsLink: Hashable {
    var page: SettingsPage
    var target: SettingsTarget?

    init(_ page: SettingsPage, _ target: SettingsTarget? = nil) {
        self.page = page
        self.target = target
    }
}

/// The link Settings should show next. Settings takes `page` when it opens or the link changes (taking clears it, so
/// a link already followed doesn't win over the page you went to after); the page that owns `target` takes it (and
/// clears it) when it appears.
@MainActor @Observable final class SettingsRouter {
    static let shared = SettingsRouter()
    private(set) var page: SettingsPage?
    var target: SettingsTarget?
    /// Bumped on every open, so opening the same page again still switches to it.
    private(set) var serial = 0

    func show(_ link: SettingsLink) {
        page = link.page
        target = link.target
        serial += 1
    }

    /// The page a link asked for, once.
    func takePage() -> SettingsPage? {
        defer { page = nil }
        return page
    }

    /// The pending target if it's one of `accepted`; it's cleared, so a page takes it once.
    func take(_ accepted: (SettingsTarget) -> Bool) -> SettingsTarget? {
        guard let target, accepted(target) else { return nil }
        self.target = nil
        return target
    }
}

/// Opens the Settings window at a page, and a thing inside it.
@MainActor func openSettings(_ link: SettingsLink) {
    SettingsRouter.shared.show(link)
    if let open = WindowOpener.shared.openSettings {
        open()
    } else {
        NSApp.sendAction(Selector(("showSettingsWindow:")), to: nil, from: nil)
    }
}

@MainActor func openSettings(_ page: SettingsPage, _ target: SettingsTarget? = nil) {
    openSettings(SettingsLink(page, target))
}

/// Settings › Tools › Computer use (the transcript's receipt has a Change link there).
@MainActor func openComputerUseSettings() { openSettings(.tools, .computerUse) }

/// "‹ Skills & extensions": the back link above a page pushed inside a Settings page.
struct SettingsBackLink: View {
    let title: String
    let action: () -> Void
    var body: some View {
        Button(action: action) { Label(title, systemImage: "chevron.left").font(.system(size: 12)) }
            .buttonStyle(.plain).foregroundStyle(Color.dsLink).padding(.bottom, 14)
    }
}
