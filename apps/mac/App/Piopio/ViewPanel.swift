import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// Comments on what you see (docs/spec/71, phase C1; direction A of docs/design/comments): a visual or an HTML file in
// the View tab of the conversation's right column, beside the conversation. Comment (or C in the page) puts pins on it;
// each pin's thread is a bubble on the view; the tray counts what's open and sends the drafts together.

/// What the View tab shows in a conversation: a visual, by its title, or an HTML file.
enum Viewed: Equatable {
    case visual(title: String)
    case file(path: String)

    /// A visual's key is its title as the engine replaces visuals (25 §3.4): trimmed, any case.
    static func key(_ title: String) -> String { title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }

    static func isHTML(_ path: String) -> Bool { ["html", "htm"].contains((path as NSString).pathExtension.lowercased()) }
}

/// A comment not sent yet: new, with where it is and a crop, or your reply in the thread of `parent`.
struct DraftComment: Identifiable, Equatable {
    let id: String
    var parent: String?
    var text: String
    var anchor: CommentAnchor?
    var crop: Data?
    /// The number on its pin (new ones only).
    var n: Int
}

/// What every conversation's View tab shows and the comments it has, sent and not.
@MainActor @Observable final class ViewCenter {
    static let shared = ViewCenter()

    /// What each conversation's View tab shows, by its id.
    private(set) var opened: [String: Viewed] = [:]
    /// Each conversation's comments and sends, as the engine last listed them.
    private(set) var lists: [String: CommentsListResult] = [:]
    /// Drafts, by conversation and surface ("<ref id>|<surface key>"). They stay in the app until sent (71 CV4).
    var drafts: [String: [DraftComment]] = [:]
    var notes: [String: String] = [:]
    /// Surfaces showing how they were when you sent your comments (Before, 71 DS3), by draft key.
    var showingBefore: Set<String> = []
    /// The newest request to show the View tab, so the session's column can come forward.
    private(set) var shownAt: [String: Date] = [:]

    func open(_ refID: String, _ viewed: Viewed) {
        opened[refID] = viewed
        shownAt[refID] = .now
        // One panel on the right: the View covers the Browser, as the Browser covers the Summary (22 §5).
        BrowserCenter.shared.openPanels.remove(refID)
    }

    func close(_ refID: String) { opened[refID] = nil }

    func load(_ ref: ContainerRef, engine: EngineController) async {
        if let list = try? await engine.commentsList(ref) { lists[ref.id] = list }
    }

    func comments(_ refID: String, on surface: CommentSurface) -> [CommentInfo] {
        (lists[refID]?.comments ?? []).filter { $0.surface.key == surface.key }
    }

    static func draftKey(_ refID: String, _ surface: CommentSurface) -> String { "\(refID)|\(surface.key)" }

    /// The newest send on this surface with its picture of the whole view: what Before shows.
    func lastSend(_ refID: String, on surface: CommentSurface) -> CommentBatch? {
        lists[refID]?.batches.last { $0.surface.key == surface.key && $0.picture != nil }
    }
}

/// The View tab: a visual or an HTML file, with its comments (CommentCanvas).
struct ViewPanel: View {
    let engine: EngineController
    let thread: ThreadModel
    /// A Build session's folder, for a file's path relative to it.
    var cwd: String?
    var onClose: (() -> Void)?

    @State private var layer = CommentLayer()
    @State private var visual: (title: String, html: String)?
    @State private var showList = false

    private var center: ViewCenter { .shared }
    private var refID: String { thread.ref.id }

    var body: some View {
        VStack(spacing: 0) {
            if let viewed = center.opened[refID], let surface = surface(viewed) {
                header(surface, viewed)
                CommentCanvas(engine: engine, thread: thread, surface: surface, layer: layer, showList: $showList) {
                    page(viewed)
                        .clipShape(RoundedRectangle(cornerRadius: 7))
                        .overlay(RoundedRectangle(cornerRadius: 7).stroke(Color.dsLine, lineWidth: 0.5))
                }
                .padding(.horizontal, 8)
            } else {
                Spacer()
                Text("Open a visual or an HTML file to see it here.").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3)
                Spacer()
            }
        }
        .task(id: refID) {
            // The newest version of the visual: a fixed one (the same title) replaces it here (71 DS3).
            while !Task.isCancelled {
                if case .visual(let title)? = center.opened[refID], let latest = Self.latestVisual(thread.document.items, key: Viewed.key(title)),
                   visual?.html != latest.html || visual?.title != latest.title {
                    visual = latest
                }
                try? await Task.sleep(for: .seconds(1))
            }
        }
        .onChange(of: center.opened[refID]) { _, _ in showList = false; layer.setOn(false) }
    }

    private func header(_ surface: CommentSurface, _ viewed: Viewed) -> some View {
        HStack(spacing: 4) {
            VStack(alignment: .leading, spacing: 1) {
                Text(surface.title).font(.system(size: 12.5, weight: .semibold)).lineLimit(1).truncationMode(.middle)
                Text(subtitle(viewed)).font(.system(size: 11)).foregroundStyle(Color.dsFg3).lineLimit(1).truncationMode(.head)
            }
            Spacer(minLength: 6)
            CommentButton(layer: layer) { if layer.on { showList = false } }
            BeforeButton(refID: refID, surface: surface)
            Button { withAnimation(.easeOut(duration: 0.15)) { showList.toggle() } } label: { Image(systemName: "list.bullet") }
                .buttonStyle(IconButtonStyle(on: showList)).help("All comments on this").accessibilityLabel("Comments")
            Menu {
                if case .file(let path) = viewed { Button("Open in Browser") { HTMLFile.openInBrowser(URL(fileURLWithPath: absolute(path))) } }
                Button("Resolve All Done") { resolveDone(surface) }.disabled(CommentCounts.line(center.comments(refID, on: surface)).done == 0)
            } label: { Image(systemName: "ellipsis") }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().frame(width: 28, height: 28).help("More")
            Button { close() } label: { Image(systemName: "xmark").font(.system(size: 12)) }
                .buttonStyle(IconButtonStyle()).help("Close the view").accessibilityLabel("Close view")
        }
        .padding(.leading, 12).padding(.trailing, 8)
        .frame(height: 48)
    }

    @ViewBuilder private func page(_ viewed: Viewed) -> some View {
        switch viewed {
        case .visual(let title):
            if let visual {
                CommentableVisual(title: visual.title, html: visual.html, layer: layer) { text, sends in
                    if sends { Task { _ = await thread.send(text) } } else { thread.draft = text }
                }
            } else {
                VStack { Spacer(); Text("“\(title)” isn't in this conversation any more.").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3); Spacer() }
                    .frame(maxWidth: .infinity)
            }
        case .file(let path):
            HTMLFile(url: URL(fileURLWithPath: absolute(path)), layer: layer)
        }
    }

    private func close() {
        layer.setOn(false)
        center.close(refID)
        onClose?()
    }

    private func resolveDone(_ surface: CommentSurface) {
        let ids = center.comments(refID, on: surface).filter { !$0.resolved && $0.status == .done }.map(\.id)
        Task { try? await engine.commentsResolve(thread.ref, ids: ids, resolved: true) }
    }

    private func surface(_ viewed: Viewed) -> CommentSurface? {
        switch viewed {
        case .visual(let title): return CommentSurface(kind: .visual, key: Viewed.key(title), title: visual?.title ?? title)
        case .file(let path):
            let full = absolute(path)
            return CommentSurface(kind: .file, key: full, title: (full as NSString).lastPathComponent, path: full)
        }
    }

    private func subtitle(_ viewed: Viewed) -> String {
        switch viewed {
        case .visual: return "A visual in this conversation"
        case .file(let path):
            let full = absolute(path)
            if let cwd, full.hasPrefix(cwd + "/") { return String(full.dropFirst(cwd.count + 1)) }
            return (full as NSString).abbreviatingWithTildeInPath
        }
    }

    private func absolute(_ path: String) -> String {
        if path.hasPrefix("/") { return path }
        if path.hasPrefix("~") { return (path as NSString).expandingTildeInPath }
        return ((cwd ?? NSHomeDirectory()) as NSString).appendingPathComponent(path)
    }

    /// The newest `show_visual` with this title in the conversation, folded into a steps line or not.
    static func latestVisual(_ items: [TimelineItem], key: String) -> (title: String, html: String)? {
        func match(_ t: ToolItem) -> (String, String)? {
            guard t.tool == "show_visual", let title = t.args["title"]?.stringValue, Viewed.key(title) == key, let html = t.args["html"]?.stringValue, !html.isEmpty else { return nil }
            return (title, html)
        }
        for item in items.reversed() {
            switch item {
            case .tool(let t): if let m = match(t) { return m }
            case .steps(let s): if let m = s.tools.reversed().lazy.compactMap(match).first { return m }
            default: continue
            }
        }
        return nil
    }
}

/// A pin, the same on any page (71 SG1): dark with a white ring (blue when Piopio asked it), a number, and its state in
/// a dot at the corner: green done, yolk a question (it waits for you), grey not done, a ring while Piopio hasn't
/// answered. Hollow while a draft.
struct CommentPin: View {
    let n: Int
    let status: CommentStatus?
    let draft: Bool
    let selected: Bool
    /// Piopio's own question (71 RS4): blue instead of dark.
    var piopio = false
    private var ink: Color { piopio ? Color(red: 0.18, green: 0.44, blue: 0.87) : Color(white: 0.12) }

    var body: some View {
        Text("\(n)")
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(draft ? Color(white: 0.12) : .white)
            .frame(width: 22, height: 22)
            .background(UnevenRoundedRectangle(topLeadingRadius: 11, bottomLeadingRadius: 3, bottomTrailingRadius: 11, topTrailingRadius: 11).fill(draft ? Color.white : ink))
            .overlay {
                if draft { UnevenRoundedRectangle(topLeadingRadius: 11, bottomLeadingRadius: 3, bottomTrailingRadius: 11, topTrailingRadius: 11).strokeBorder(Color(white: 0.12), lineWidth: 1.5) }
            }
            .padding(2)
            .background(UnevenRoundedRectangle(topLeadingRadius: 13, bottomLeadingRadius: 4, bottomTrailingRadius: 13, topTrailingRadius: 13).fill(Color.white))
            .overlay {
                if selected { UnevenRoundedRectangle(topLeadingRadius: 14, bottomLeadingRadius: 5, bottomTrailingRadius: 14, topTrailingRadius: 14).stroke(ink, lineWidth: 2).padding(-2) }
            }
            .shadow(color: .black.opacity(0.25), radius: 3, y: 2)
            .overlay(alignment: .topTrailing) { badge.offset(x: 4, y: -4) }
    }

    @ViewBuilder private var badge: some View {
        switch status {
        case .done?: dot(Color(red: 0.18, green: 0.62, blue: 0.34)) { Image(systemName: "checkmark").font(.system(size: 6.5, weight: .heavy)).foregroundStyle(.white) }
        case .question?: dot(Color.dsWaiting) { EmptyView() }
        case .notDone?: dot(Color(white: 0.6)) { EmptyView() }
        case .sent?: Circle().fill(Color.white).frame(width: 12, height: 12).overlay(Circle().stroke(Color(white: 0.6), lineWidth: 1.5)).overlay(Circle().stroke(Color.white, lineWidth: 1.5).padding(-1.5))
        case nil: EmptyView()
        }
    }

    private func dot(_ color: Color, @ViewBuilder _ content: () -> some View) -> some View {
        Circle().fill(color).frame(width: 12, height: 12).overlay(content()).overlay(Circle().stroke(Color.white, lineWidth: 1.5).padding(-0.75))
    }
}

/// The status Piopio gave, as a small tag in the thread.
struct StatusTag: View {
    let status: CommentStatus

    var body: some View {
        Text(CommentWords.status(status))
            .font(.system(size: 10.5, weight: .semibold))
            .padding(.horizontal, 6).padding(.vertical, 1)
            .foregroundStyle(status == .done ? Color.dsGreen : status == .question ? Color.dsWaitingText : Color.dsFg2)
            .background(RoundedRectangle(cornerRadius: 5).fill(status == .done ? Color.dsGreen.opacity(0.13) : status == .question ? Color.dsWaitingTint : Color.dsChip))
    }
}
