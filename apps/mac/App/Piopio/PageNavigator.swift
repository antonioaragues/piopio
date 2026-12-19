import AppKit
import PiopioKit
import SwiftUI

// Back and forward between the pages you opened (docs/design/history-nav, option A): ‹ › beside the sidebar toggle,
// ⌘[ and ⌘], the mouse's side buttons and a trackpad swipe. Holding or right-clicking an arrow lists where it goes.

/// The main window's page history. One step is one page (`SidebarItem.raw`); start pages and project redirects are
/// passed through, never returned to. Not saved when you quit.
@MainActor @Observable final class PageNavigator {
    static let shared = PageNavigator()

    private(set) var history = PageHistory()
    /// The page on screen.
    private(set) var current = SidebarItem.home.raw
    /// Whether a place still exists (set by the main window, which owns the engine).
    @ObservationIgnored var engine: EngineController?
    /// The page Back or Forward just opened: arriving there isn't a new visit.
    @ObservationIgnored private var arriving: String?

    /// The window opened its first page.
    func start(at page: String) { current = page }

    /// The window changed page, by any means.
    func moved(from old: String, to new: String) {
        current = new
        if arriving == new { arriving = nil; return }
        arriving = nil
        history.leave(Self.isPlace(old) ? old : nil)
    }

    var canGoBack: Bool { history.backTarget(from: here, isValid: isValid) != nil }
    var canGoForward: Bool { history.forwardTarget(from: here, isValid: isValid) != nil }
    var backList: [String] { history.backList(from: here, isValid: isValid) }
    var forwardList: [String] { history.forwardList(from: here, isValid: isValid) }

    /// One step back. False when there's nowhere to go.
    @discardableResult func goBack() -> Bool {
        guard let target = history.goBack(from: here, isValid: isValid) else { return false }
        open(target)
        return true
    }

    @discardableResult func goForward() -> Bool {
        guard let target = history.goForward(from: here, isValid: isValid) else { return false }
        open(target)
        return true
    }

    /// Straight to a place from an arrow's list.
    func go(to target: String, forward: Bool) {
        let found = forward ? history.goForward(to: target, from: here, isValid: isValid) : history.goBack(to: target, from: here, isValid: isValid)
        if let found { open(found) }
    }

    /// The page on screen, when it's one to come back to.
    private var here: String? { Self.isPlace(current) ? current : nil }

    private func open(_ page: String) {
        arriving = page
        NotificationCenter.default.post(name: .selectItem, object: page)
    }

    /// Pages you only pass through (a start page, What's New, the update) and a project, which only redirects.
    static func isPlace(_ page: String) -> Bool {
        let item = SidebarItem(raw: page)
        if case .project = item { return false }
        return !item.isTransient
    }

    /// A conversation, agent, automation or app you deleted since is skipped. Until the engine has loaded its lists,
    /// everything counts.
    private func isValid(_ page: String) -> Bool {
        guard let engine, engine.status == .ready else { return true }
        switch SidebarItem(raw: page) {
        case .chat(let id): return engine.threads.contains { $0.ref.id == id }
        case .session(let id): return engine.buildSessions.contains { $0.ref.id == id }
        case .agent(let id): return engine.agents.contains { $0.ref.id == id }
        case .board(let id): return engine.projects.contains { $0.id == id }
        case .automation(let id): return engine.automations.contains { $0.id == id }
        case .factory(let id): return engine.factories.contains { $0.id == id }
        case .app(let path): return FileManager.default.fileExists(atPath: path)
        default: return true
        }
    }

    /// A place's name and glyph, for the arrows' lists and tooltips.
    func label(_ page: String) -> (title: String, symbol: String) {
        let item = SidebarItem(raw: page)
        switch item {
        case .home: return ("Home", "house")
        case .index(let section): return (section.title, "list.bullet")
        case .board(let id): return ((engine?.projects.first { $0.id == id }?.name).map { "\($0) Board" } ?? "Board", "rectangle.split.3x1")
        case .session(let id): return (engine?.buildSessions.first { $0.ref.id == id }?.title ?? "Session", "bubble.left")
        case .chat(let id): return (engine?.threads.first { $0.ref.id == id }?.title ?? "Conversation", "bubble.left")
        case .agent(let id): return (engine?.agents.first { $0.ref.id == id }?.title ?? "Agent", "person.crop.circle")
        case .automations: return ("Automations", "clock.arrow.circlepath")
        case .automation(let id): return (engine?.automations.first { $0.id == id }?.name ?? "Automation", "clock.arrow.circlepath")
        case .factories: return ("Factories", "shippingbox")
        case .factory(let id): return (engine?.factories.first { $0.id == id }?.name ?? "Factory", "shippingbox")
        case .factoryJob: return ("Factory job", "shippingbox")
        case .library: return ("Library", "books.vertical")
        case .app(let path): return (URL(fileURLWithPath: path).deletingPathExtension().lastPathComponent, "square.grid.2x2")
        case .overview: return ("Overview", "chart.bar")
        case .project, .start, .newSession, .whatsNew, .update: return ("New Conversation", "square.and.pencil")
        }
    }
}

extension Notification.Name {
    /// View › Back (⌘[) and Forward (⌘]).
    static let goBack = Notification.Name("piopio.goBack")
    static let goForward = Notification.Name("piopio.goForward")
}

/// The top bar's controls after the traffic lights: the sidebar toggle, then Back and Forward. The same in the
/// sidebar and, while it's hidden, over the content, so they never move.
struct TopBarControls: View {
    var body: some View {
        HStack(spacing: 2) {
            SidebarToggle()
            HistoryArrow(forward: false)
            HistoryArrow(forward: true)
        }
    }

    /// Their width: three 28pt buttons, 2pt apart.
    static let width: CGFloat = 3 * 28 + 2 * 2
}

/// Back or Forward: a click takes one step; holding or right-clicking lists the places it can reach.
private struct HistoryArrow: View {
    let forward: Bool
    private var nav: PageNavigator { .shared }

    var body: some View {
        let places = forward ? nav.forwardList : nav.backList
        let name = forward ? "Forward" : "Back"
        Menu {
            items(places)
        } label: {
            Image(systemName: forward ? "chevron.right" : "chevron.left").font(.system(size: 13, weight: .medium))
        } primaryAction: {
            if forward { nav.goForward() } else { nav.goBack() }
        }
        .menuStyle(.button).buttonStyle(IconButtonStyle()).menuIndicator(.hidden).fixedSize()
        .contextMenu { items(places) }
        .disabled(places.isEmpty)
        .opacity(places.isEmpty ? 0.4 : 1)
        .help(places.first.map { "\(name) to \(nav.label($0).title)" } ?? name)
        .accessibilityLabel(name)
    }

    @ViewBuilder private func items(_ places: [String]) -> some View {
        ForEach(places, id: \.self) { page in
            let label = nav.label(page)
            Button { nav.go(to: page, forward: forward) } label: { Label(label.title, systemImage: label.symbol) }
        }
    }
}

/// The mouse's back and forward buttons and a trackpad swipe between pages, in the main window only.
struct HistoryEvents: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView { Monitor() }
    func updateNSView(_ nsView: NSView, context: Context) {}

    private final class Monitor: NSView {
        private var token: Any?

        override func viewDidMoveToWindow() {
            super.viewDidMoveToWindow()
            if let token { NSEvent.removeMonitor(token) }
            token = nil
            guard window != nil else { return }
            token = NSEvent.addLocalMonitorForEvents(matching: [.otherMouseDown, .swipe]) { [weak self] event in
                let back: Bool
                switch event.type {
                case .otherMouseDown where event.buttonNumber == 3: back = true
                case .otherMouseDown where event.buttonNumber == 4: back = false
                // A swipe right (deltaX 1) goes back, as in Safari.
                case .swipe where event.deltaX != 0: back = event.deltaX > 0
                default: return event
                }
                let windowNumber = event.windowNumber
                let handled = MainActor.assumeIsolated {
                    guard let self, self.window?.windowNumber == windowNumber else { return false }
                    if back { PageNavigator.shared.goBack() } else { PageNavigator.shared.goForward() }
                    return true
                }
                return handled ? nil : event
            }
        }
    }
}
