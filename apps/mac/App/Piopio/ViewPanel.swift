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
}

/// The View tab: the page with its pins, a bubble for the selected one, and the tray.
struct ViewPanel: View {
    let engine: EngineController
    let thread: ThreadModel
    /// A Build session's folder, for a file's path relative to it.
    var cwd: String?
    var onClose: (() -> Void)?

    @State private var layer = CommentLayer()
    @State private var selected: String?
    @State private var reply = ""
    @State private var sending = false
    @State private var problem: String?
    @State private var visual: (title: String, html: String)?
    @State private var showList = false
    @FocusState private var typing: Bool

    private var center: ViewCenter { .shared }
    /// The number the next new comment gets: after every comment of the conversation (numbered per conversation).
    private var nextNumber: Int { (center.lists[refID]?.comments.map(\.n).max() ?? 0) + 1 }
    private var refID: String { thread.ref.id }

    var body: some View {
        VStack(spacing: 0) {
            if let viewed = center.opened[refID], let surface = surface(viewed) {
                header(surface, viewed)
                ZStack(alignment: .topLeading) {
                    page(viewed)
                    if center.opened[refID] != nil { pins(surface) }
                    if showList { list(surface) }
                }
                .clipShape(RoundedRectangle(cornerRadius: 7))
                .overlay(RoundedRectangle(cornerRadius: 7).stroke(Color.dsLine, lineWidth: 0.5))
                .padding([.horizontal], 8)
                tray(surface)
            } else {
                Spacer()
                Text("Open a visual or an HTML file to see it here.").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3)
                Spacer()
            }
        }
        .task(id: refID) {
            await center.load(thread.ref, engine: engine)
            // The newest version of the visual: a fixed one (the same title) replaces it here (71 DS3).
            while !Task.isCancelled {
                if case .visual(let title)? = center.opened[refID], let latest = Self.latestVisual(thread.document.items, key: Viewed.key(title)),
                   visual?.html != latest.html || visual?.title != latest.title {
                    visual = latest
                }
                try? await Task.sleep(for: .seconds(1))
            }
        }
        .onAppear { wire() }
        .onChange(of: center.opened[refID]) { _, _ in selected = nil; showList = false; layer.setOn(false) }
    }

    // MARK: Pieces

    private func header(_ surface: CommentSurface, _ viewed: Viewed) -> some View {
        HStack(spacing: 4) {
            VStack(alignment: .leading, spacing: 1) {
                Text(surface.title).font(.system(size: 12.5, weight: .semibold)).lineLimit(1).truncationMode(.middle)
                Text(subtitle(viewed)).font(.system(size: 11)).foregroundStyle(Color.dsFg3).lineLimit(1).truncationMode(.head)
            }
            Spacer(minLength: 6)
            Button { toggle() } label: {
                HStack(spacing: 5) {
                    Image(systemName: "text.bubble").font(.system(size: 12))
                    Text("Comment").font(.system(size: 12))
                    Text("C").font(.system(size: 11)).opacity(0.6)
                }
                .padding(.horizontal, 9).frame(height: 26)
                .foregroundStyle(layer.on ? Color.dsInvFg : Color.dsFg2)
                .background(RoundedRectangle(cornerRadius: 7).fill(layer.on ? Color.dsInv : Color.clear))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .help(layer.on ? "Stop commenting (Esc)" : "Click a spot or drag an area to comment on it (C in the page)")
            .accessibilityLabel(layer.on ? "Stop commenting" : "Comment")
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

    /// The pins (drawn by the app, over the page), the hover outline and the drag, and the selected pin's bubble.
    private func pins(_ surface: CommentSurface) -> some View {
        let comments = center.comments(refID, on: surface).filter { !$0.resolved }
        let drafts = (center.drafts[ViewCenter.draftKey(refID, surface)] ?? []).filter { $0.parent == nil }
        return GeometryReader { geo in
            ZStack(alignment: .topLeading) {
                if layer.on, let hover = layer.hover, layer.dragging == nil {
                    Outline(rect: hover.rect, label: hover.label)
                }
                if let drag = layer.dragging {
                    RoundedRectangle(cornerRadius: 6).strokeBorder(style: StrokeStyle(lineWidth: 1.5, dash: [5, 3])).foregroundStyle(Color(white: 0.12))
                        .frame(width: drag.width, height: drag.height).offset(x: drag.minX, y: drag.minY).allowsHitTesting(false)
                }
                ForEach(comments) { c in
                    if case .some(.some(let place)) = layer.places[c.id] {
                        pinMark(place: place, n: c.n, status: c.status, draft: false, key: c.id)
                    }
                }
                ForEach(Array(drafts.enumerated()), id: \.element.id) { i, d in
                    if case .some(.some(let place)) = layer.places[d.id] {
                        pinMark(place: place, n: nextNumber + i, status: nil, draft: true, key: d.id)
                    }
                }
                if let selected, let place = layer.places[selected] ?? nil {
                    bubble(for: selected, surface: surface)
                        .frame(width: 262)
                        .offset(Self.bubbleOffset(pin: place.point, size: geo.size))
                }
            }
            .frame(width: geo.size.width, height: geo.size.height, alignment: .topLeading)
            .onChange(of: trackKey(comments, drafts)) { _, _ in track(comments, drafts) }
            .onAppear { track(comments, drafts) }
        }
    }

    private func pinMark(place: CommentLayer.Place, n: Int, status: CommentStatus?, draft: Bool, key: String) -> some View {
        ZStack(alignment: .topLeading) {
            if place.isArea {
                RoundedRectangle(cornerRadius: 6)
                    .strokeBorder(style: StrokeStyle(lineWidth: 1.5, dash: draft ? [5, 3] : []))
                    .foregroundStyle(Color(white: 0.12))
                    .background(RoundedRectangle(cornerRadius: 6).fill(Color(white: 0.12).opacity(0.04)))
                    .frame(width: place.size.width, height: place.size.height)
                    .offset(x: place.point.x, y: place.point.y)
                    .allowsHitTesting(false)
            }
            Button { select(key) } label: { CommentPin(n: n, status: status, draft: draft, selected: selected == key) }
                .buttonStyle(.plain)
                .offset(x: (place.isArea ? place.point.x + place.size.width : place.point.x) - 4, y: place.point.y - 22)
                .accessibilityLabel("Comment \(n)")
        }
    }

    @ViewBuilder private func bubble(for key: String, surface: CommentSurface) -> some View {
        let draftsKey = ViewCenter.draftKey(refID, surface)
        VStack(alignment: .leading, spacing: 9) {
            if let draft = center.drafts[draftsKey]?.first(where: { $0.id == key }) {
                // A new comment: what to change here.
                TextField("What should change here?", text: draftText(draftsKey, draft.id), axis: .vertical)
                    .textFieldStyle(.plain).font(.system(size: 12.5)).lineLimit(1...6)
                    .padding(.horizontal, 8).padding(.vertical, 6)
                    .background(RoundedRectangle(cornerRadius: 7).fill(Color.dsField))
                    .focused($typing)
                    .onSubmit { commitDraft(draftsKey, draft.id) }
                HStack {
                    Text("↩ Comment · ⌘↩ Send all").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
                    Spacer()
                    Button("Delete") { removeDraft(draftsKey, draft.id) }.buttonStyle(.plain).font(.system(size: 11)).foregroundStyle(Color.dsFg3)
                }
            } else if let c = center.comments(refID, on: surface).first(where: { $0.id == key }) {
                ForEach(Array(c.thread.enumerated()), id: \.offset) { _, note in
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            Text(note.by == .you ? "You" : "Piopio").font(.system(size: 11.5, weight: .semibold))
                            if let status = note.status { StatusTag(status: status) }
                            Text(Self.when(note.at)).font(.system(size: 11)).foregroundStyle(Color.dsFg3)
                        }
                        Text(note.text).font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                    }
                }
                if c.status == .sent, c.thread.last?.by == .you {
                    HStack(spacing: 6) { ProgressView().controlSize(.mini); Text("Waiting for Piopio").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3) }
                }
                let pending = center.drafts[draftsKey]?.first { $0.parent == c.id }
                TextField(pending == nil ? "Reply…" : "Your reply goes with the next send", text: $reply, axis: .vertical)
                    .textFieldStyle(.plain).font(.system(size: 12.5)).lineLimit(1...5)
                    .padding(.horizontal, 8).padding(.vertical, 6)
                    .background(RoundedRectangle(cornerRadius: 7).fill(Color.dsField))
                    .focused($typing)
                    .onSubmit { addReply(draftsKey, to: c) }
                    .onAppear { reply = pending?.text ?? "" }
                HStack {
                    Text(pending == nil ? "↩ adds it to the next send" : "In the next send").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
                    Spacer()
                    Button(c.resolved ? "Reopen" : "Resolve") { resolve([c.id], !c.resolved) }
                        .buttonStyle(.plain).font(.system(size: 11.5, weight: .semibold))
                }
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 11).fill(Color.dsCard))
        .overlay(RoundedRectangle(cornerRadius: 11).stroke(Color.dsLine, lineWidth: 0.5))
        .shadow(color: .black.opacity(0.16), radius: 12, y: 6)
        .onExitCommand { escape(draftsKey, key) }
    }

    @ViewBuilder private func tray(_ surface: CommentSurface) -> some View {
        let key = ViewCenter.draftKey(refID, surface)
        let drafts = (center.drafts[key] ?? []).filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        let counts = CommentCounts.line(center.comments(refID, on: surface))
        HStack(spacing: 10) {
            if let problem {
                Text(problem).font(.system(size: 12)).foregroundStyle(Color.dsRed).lineLimit(2)
                Spacer()
            } else if !drafts.isEmpty {
                Text("\(drafts.count) \(drafts.count == 1 ? "draft" : "drafts")").font(.system(size: 12, weight: .semibold))
                TextField("A note for all…", text: Binding(get: { center.notes[key] ?? "" }, set: { center.notes[key] = $0 }))
                    .textFieldStyle(.plain).font(.system(size: 12))
                    .padding(.horizontal, 9).padding(.vertical, 5)
                    .background(RoundedRectangle(cornerRadius: 7).fill(Color.dsField))
                    .onSubmit { send(surface) }
            } else if counts.open > 0 {
                (Text("\(counts.open)").fontWeight(.semibold) + Text(counts.open == 1 ? " comment" : " comments")
                    + Text(counts.done > 0 ? " · \(counts.done) done" : "")
                    + (counts.waiting > 0 ? Text(" · ") + Text("\(counts.waiting) waiting for you").fontWeight(.semibold) : Text("")))
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                Spacer()
                if counts.done > 0 { Button("Resolve done") { resolveDone(surface) }.buttonStyle(.plain).font(.system(size: 12, weight: .semibold)) }
            } else {
                Text(layer.on ? "Click a spot or drag an area · Esc to stop" : "Comment to point at what should change.").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                Spacer()
            }
            if !drafts.isEmpty {
                Button(sending ? "Sending…" : "Send \(drafts.count)") { send(surface) }
                    .buttonStyle(PillStyle(kind: .primary, compact: true))
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(sending)
            }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
    }

    /// Every comment on this, open and resolved, over the page (71 S6).
    private func list(_ surface: CommentSurface) -> some View {
        let all = center.comments(refID, on: surface)
        return ScrollView {
            VStack(alignment: .leading, spacing: 2) {
                if all.isEmpty { Text("No comments yet.").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3).padding(12) }
                ForEach(all) { c in
                    Button {
                        showList = false
                        if !c.resolved { select(c.id) }
                    } label: {
                        HStack(alignment: .top, spacing: 9) {
                            CommentPin(n: c.n, status: c.resolved ? nil : c.status, draft: false, selected: false).scaleEffect(0.82)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(c.thread.first?.text ?? "").font(.system(size: 12.5)).lineLimit(2)
                                if let last = c.thread.last, last.by == .piopio { Text("Piopio: \(last.text)").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3).lineLimit(2) }
                                if layer.places[c.id] == .some(nil), !c.resolved { Text("Unplaced: that part isn't on the page now").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3) }
                            }
                            Spacer()
                            Text(c.resolved ? "Resolved" : Self.statusWord(c.status)).font(.system(size: 11.5)).foregroundStyle(Color.dsFg3)
                        }
                        .opacity(c.resolved ? 0.6 : 1)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .contextMenu {
                        Button(c.resolved ? "Reopen" : "Resolve") { resolve([c.id], !c.resolved) }
                        Button("Delete") { Task { try? await engine.commentsDelete(thread.ref, id: c.id) } }
                    }
                }
            }
            .padding(.vertical, 6)
        }
        .background(Color.dsWin)
    }

    // MARK: Doing

    private func wire() {
        layer.onPick = { pick in Task { await picked(pick) } }
        layer.onEscape = { if selected == nil { layer.setOn(false) } else { selected = nil } }
        layer.onToggle = { toggle() }
    }

    private func toggle() {
        layer.setOn(!layer.on)
        if layer.on { showList = false }
    }

    private func close() {
        layer.setOn(false)
        center.close(refID)
        onClose?()
    }

    private func picked(_ pick: CommentLayer.Pick) async {
        guard let viewed = center.opened[refID], let surface = surface(viewed) else { return }
        let key = ViewCenter.draftKey(refID, surface)
        // A draft with nothing written yet is replaced by the new spot.
        center.drafts[key]?.removeAll { $0.parent == nil && $0.text.trimmingCharacters(in: .whitespaces).isEmpty }
        let n = nextNumber + (center.drafts[key] ?? []).filter { $0.parent == nil }.count
        let crop = await layer.crop(pick, number: n)
        let draft = DraftComment(id: "draft-\(UUID().uuidString.prefix(8))", text: "", anchor: pick.anchor, crop: crop, n: n)
        center.drafts[key, default: []].append(draft)
        selected = draft.id
        typing = true
    }

    private func select(_ key: String) {
        selected = selected == key ? nil : key
        reply = ""
        typing = selected != nil
    }

    private func draftText(_ key: String, _ id: String) -> Binding<String> {
        Binding(get: { center.drafts[key]?.first { $0.id == id }?.text ?? "" }, set: { text in
            if let i = center.drafts[key]?.firstIndex(where: { $0.id == id }) { center.drafts[key]?[i].text = text }
        })
    }

    private func commitDraft(_ key: String, _ id: String) {
        if center.drafts[key]?.first(where: { $0.id == id })?.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true { removeDraft(key, id) }
        selected = nil
    }

    private func removeDraft(_ key: String, _ id: String) {
        center.drafts[key]?.removeAll { $0.id == id }
        if selected == id { selected = nil }
    }

    private func escape(_ key: String, _ id: String) {
        if let d = center.drafts[key]?.first(where: { $0.id == id }), d.text.trimmingCharacters(in: .whitespaces).isEmpty { removeDraft(key, id) }
        selected = nil
    }

    private func addReply(_ key: String, to c: CommentInfo) {
        let text = reply.trimmingCharacters(in: .whitespacesAndNewlines)
        center.drafts[key]?.removeAll { $0.parent == c.id }
        if !text.isEmpty { center.drafts[key, default: []].append(DraftComment(id: "reply-\(c.id)", parent: c.id, text: text, n: c.n)) }
        selected = nil
    }

    private func send(_ surface: CommentSurface) {
        let key = ViewCenter.draftKey(refID, surface)
        let drafts = (center.drafts[key] ?? []).filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        guard !drafts.isEmpty, !sending else { return }
        sending = true
        problem = nil
        selected = nil
        Task {
            defer { sending = false }
            let page = await layer.picture()
            let comments = drafts.map { d in
                CommentDraft(id: d.parent, text: d.text.trimmingCharacters(in: .whitespacesAndNewlines), anchor: d.parent == nil ? d.anchor : nil, crop: d.crop?.base64EncodedString())
            }
            let note = center.notes[key]?.trimmingCharacters(in: .whitespacesAndNewlines)
            do {
                _ = try await engine.commentsSend(CommentsSendParams(ref: thread.ref, surface: surface, comments: comments, note: note?.isEmpty == false ? note : nil, page: page?.base64EncodedString()))
                center.drafts[key] = nil
                center.notes[key] = nil
                layer.setOn(false)
                await center.load(thread.ref, engine: engine)
            } catch {
                problem = "Not sent: \(error.localizedDescription)"
                Task { try? await Task.sleep(for: .seconds(6)); problem = nil }
            }
        }
    }

    private func resolve(_ ids: [String], _ resolved: Bool) {
        if let selected, ids.contains(selected), resolved { self.selected = nil }
        Task { try? await engine.commentsResolve(thread.ref, ids: ids, resolved: resolved) }
    }

    private func resolveDone(_ surface: CommentSurface) {
        resolve(center.comments(refID, on: surface).filter { !$0.resolved && $0.status == .done }.map(\.id), true)
    }

    private func track(_ comments: [CommentInfo], _ drafts: [DraftComment]) {
        var anchors: [String: CommentAnchor] = [:]
        for c in comments { anchors[c.id] = c.anchor }
        for d in drafts { if let a = d.anchor { anchors[d.id] = a } }
        layer.track(anchors)
    }

    private func trackKey(_ comments: [CommentInfo], _ drafts: [DraftComment]) -> [String] { comments.map(\.id) + drafts.map(\.id) }

    // MARK: Helpers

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

    /// The bubble beside its pin: to the right when it fits, else to the left; always inside the view.
    static func bubbleOffset(pin: CGPoint, size: CGSize) -> CGSize {
        let w: CGFloat = 262, h: CGFloat = 180
        var x = pin.x + 18
        if x + w > size.width - 8 { x = pin.x - w - 10 }
        x = min(max(8, x), max(8, size.width - w - 8))
        let y = min(max(8, pin.y - 10), max(8, size.height - h - 8))
        return CGSize(width: x, height: y)
    }

    static func statusWord(_ status: CommentStatus) -> String {
        switch status {
        case .sent: "Sent"
        case .done: "Done"
        case .question: "Question"
        case .notDone: "Not done"
        }
    }

    static func when(_ iso: String) -> String {
        guard let date = (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(iso)) ?? (try? Date.ISO8601FormatStyle().parse(iso)) else { return "" }
        let minutes = Int(Date.now.timeIntervalSince(date) / 60)
        if minutes < 1 { return "· just now" }
        if minutes < 60 { return "· \(minutes) min" }
        return "· " + date.formatted(date: .omitted, time: .shortened)
    }
}

/// A pin, the same on any page (71 SG1): dark with a white ring, a number, and its state in a dot at the corner:
/// green done, yolk a question (it waits for you), grey not done, a ring while Piopio hasn't answered. Hollow while a draft.
struct CommentPin: View {
    let n: Int
    let status: CommentStatus?
    let draft: Bool
    let selected: Bool

    var body: some View {
        Text("\(n)")
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(draft ? Color(white: 0.12) : .white)
            .frame(width: 22, height: 22)
            .background(UnevenRoundedRectangle(topLeadingRadius: 11, bottomLeadingRadius: 3, bottomTrailingRadius: 11, topTrailingRadius: 11).fill(draft ? Color.white : Color(white: 0.12)))
            .overlay {
                if draft { UnevenRoundedRectangle(topLeadingRadius: 11, bottomLeadingRadius: 3, bottomTrailingRadius: 11, topTrailingRadius: 11).strokeBorder(Color(white: 0.12), lineWidth: 1.5) }
            }
            .padding(2)
            .background(UnevenRoundedRectangle(topLeadingRadius: 13, bottomLeadingRadius: 4, bottomTrailingRadius: 13, topTrailingRadius: 13).fill(Color.white))
            .overlay {
                if selected { UnevenRoundedRectangle(topLeadingRadius: 14, bottomLeadingRadius: 5, bottomTrailingRadius: 14, topTrailingRadius: 14).stroke(Color(white: 0.12), lineWidth: 2).padding(-2) }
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
        Text(ViewPanel.statusWord(status))
            .font(.system(size: 10.5, weight: .semibold))
            .padding(.horizontal, 6).padding(.vertical, 1)
            .foregroundStyle(status == .done ? Color.dsGreen : status == .question ? Color.dsWaitingText : Color.dsFg2)
            .background(RoundedRectangle(cornerRadius: 5).fill(status == .done ? Color.dsGreen.opacity(0.13) : status == .question ? Color.dsWaitingTint : Color.dsChip))
    }
}

/// What's under the pointer in comment mode, with its role and name.
private struct Outline: View {
    let rect: CGRect
    let label: String

    var body: some View {
        ZStack(alignment: .topLeading) {
            RoundedRectangle(cornerRadius: 4).strokeBorder(Color(red: 0.18, green: 0.44, blue: 0.87), lineWidth: 1.5)
                .background(RoundedRectangle(cornerRadius: 4).fill(Color(red: 0.18, green: 0.44, blue: 0.87).opacity(0.07)))
                .frame(width: max(rect.width, 2), height: max(rect.height, 2))
            if !label.isEmpty {
                Text(label).font(.system(size: 10.5, weight: .medium)).foregroundStyle(.white).lineLimit(1)
                    .padding(.horizontal, 6).frame(height: 18)
                    .background(RoundedRectangle(cornerRadius: 4).fill(Color(red: 0.18, green: 0.44, blue: 0.87)))
                    .offset(y: rect.minY >= 20 ? -20 : rect.height + 2)
            }
        }
        .offset(x: rect.minX, y: rect.minY)
        .allowsHitTesting(false)
    }
}
