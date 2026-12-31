import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// Comments on what you see (docs/spec/71; direction A of docs/design/comments): the pins, the bubble, the list and the
// tray over any page Piopio shows with a CommentLayer: a visual or an HTML file in the View tab (C1), a page of your
// app in the Browser's project preview (C2).

/// What the canvas needs from what it draws on: a web page's CommentLayer, or a simulator's screen (C5).
@MainActor protocol CommentPage: AnyObject {
    var on: Bool { get }
    var hover: CommentLayer.Hover? { get }
    var dragging: CGRect? { get }
    var places: [String: CommentLayer.Place?] { get }
    var ready: Bool { get }
    /// C on the page turns comment mode on and off (not on your own app or a device).
    var takesC: Bool { get }
    var onPick: ((CommentLayer.Pick) -> Void)? { get set }
    var onEscape: (() -> Void)? { get set }
    var onToggle: (() -> Void)? { get set }
    func setOn(_ value: Bool)
    func track(_ anchors: [String: CommentAnchor])
    func crop(_ pick: CommentLayer.Pick, number: Int) async -> Data?
    func picture() async -> Data?
}

extension CommentLayer: CommentPage {}

/// A page with comments: the page, the pins drawn over it, the selected pin's bubble, the list, and the tray under it.
struct CommentCanvas<Page: View>: View {
    let engine: EngineController
    let thread: ThreadModel
    let surface: CommentSurface
    let layer: any CommentPage
    @Binding var showList: Bool
    /// The tray shows with nothing to count or send (the View tab); the Browser keeps it for when you comment.
    var trayWhenIdle = true
    /// How far what the page draws may reach outside it: a device's frame around its screen (68 §4.12). Pins stay on it.
    var overflow: CGFloat = 0
    @ViewBuilder let page: () -> Page

    @State private var selected: String?
    @State private var reply = ""
    @State private var sending = false
    @State private var problem: String?
    @FocusState private var typing: Bool

    private var center: ViewCenter { .shared }
    private var refID: String { thread.ref.id }
    private var draftsKey: String { ViewCenter.draftKey(refID, surface) }
    /// The number the next new comment gets: after every comment of the conversation (numbered per conversation).
    private var nextNumber: Int { (center.lists[refID]?.comments.map(\.n).max() ?? 0) + 1 }

    var body: some View {
        VStack(spacing: 0) {
            // Over the page itself, at its own frame: a device's screen keeps its shape inside the space it's given.
            page()
                .overlay(alignment: .topLeading) {
                    ZStack(alignment: .topLeading) {
                        if before == nil { pins }
                        if let before { beforeOverlay(before) }
                        if showList { list }
                    }
                }
                .clipShape(Rectangle().inset(by: -overflow))
            if showsTray { tray }
        }
        .task(id: refID) { await center.load(thread.ref, engine: engine) }
        // How each spot looked after a done answer (71 RS5): taken once the page has settled after the change.
        .task(id: afterWanted.map { "\($0.comment.id)@\($0.answer)" }) { await takeAfterPictures() }
        .onAppear {
            wire()
            Task { await engine.commentsViewing(thread.ref, surface: surface, open: true) }
        }
        // What's open is where Piopio may ask on a pin (71 RS4): the engine knows while it shows, and not after.
        .onChange(of: surface) { old, new in
            selected = nil
            showList = false
            Task {
                await engine.commentsViewing(thread.ref, surface: old, open: false)
                await engine.commentsViewing(thread.ref, surface: new, open: true)
            }
        }
        .onDisappear { Task { await engine.commentsViewing(thread.ref, surface: surface, open: false) } }
    }

    /// The send Before shows, while you look at it.
    private var before: CommentBatch? {
        center.showingBefore.contains(draftsKey) ? center.lastSend(refID, on: surface) : nil
    }

    /// The whole view as you sent your comments, over the page, with when (71 DS3).
    private func beforeOverlay(_ send: CommentBatch) -> some View {
        ZStack(alignment: .bottomLeading) {
            Color.dsWin
            if let path = send.picture, let image = NSImage(contentsOfFile: path) {
                Image(nsImage: image).resizable().aspectRatio(contentMode: .fit).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            }
            Text("As you sent your comments \(Self.when(send.at))")
                .font(.system(size: 11, weight: .medium)).foregroundStyle(.white)
                .padding(.horizontal, 8).frame(height: 22)
                .background(Capsule().fill(Color(white: 0.12).opacity(0.86)))
                .padding(8)
        }
        .onTapGesture { center.showingBefore.remove(draftsKey) }
        .accessibilityLabel("The page as you sent your comments")
    }

    /// Done answers whose spot has no picture since (or one from an earlier answer), with the answer's time.
    private var afterWanted: [(comment: CommentInfo, answer: String)] {
        center.comments(refID, on: surface).compactMap { c in
            guard !c.resolved, c.status == .done, let note = c.thread.last(where: { $0.by == .piopio && $0.status == .done }),
                  c.after?.answer != note.at, case .some(.some) = layer.places[c.id] else { return nil }
            return (c, note.at)
        }
    }

    private func takeAfterPictures() async {
        guard !afterWanted.isEmpty else { return }
        // The change reloads the page or redraws the visual: give it a moment, then look again at what's still wanted.
        try? await Task.sleep(for: .seconds(2))
        guard !Task.isCancelled, layer.ready else { return }
        for (c, answer) in afterWanted {
            guard case .some(.some(let place)) = layer.places[c.id] else { continue }
            let pick = CommentLayer.Pick(anchor: c.anchor, rect: place.isArea ? CGRect(origin: place.point, size: place.size) : .zero, point: place.point)
            guard let jpeg = await layer.crop(pick, number: c.n) else { continue }
            try? await engine.commentsAfter(thread.ref, id: c.id, answer: answer, jpeg: jpeg)
        }
    }

    private var showsTray: Bool {
        trayWhenIdle || layer.on || problem != nil || !(center.drafts[draftsKey] ?? []).isEmpty || CommentCounts.line(center.comments(refID, on: surface)).open > 0
    }

    // MARK: Pins

    /// The pins (drawn by the app, over the page), the hover outline and the drag, and the selected pin's bubble.
    private var pins: some View {
        let comments = center.comments(refID, on: surface).filter { !$0.resolved }
        let drafts = (center.drafts[draftsKey] ?? []).filter { $0.parent == nil }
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
                        pinMark(place: place, n: c.n, status: c.status, draft: false, key: c.id, piopio: c.thread.first?.by == .piopio)
                    }
                }
                ForEach(Array(drafts.enumerated()), id: \.element.id) { i, d in
                    if case .some(.some(let place)) = layer.places[d.id] {
                        pinMark(place: place, n: nextNumber + i, status: nil, draft: true, key: d.id)
                    }
                }
                if let selected, let place = layer.places[selected] ?? nil {
                    bubble(for: selected)
                        .frame(width: 262)
                        .offset(Self.bubbleOffset(pin: place.point, size: geo.size))
                }
            }
            .frame(width: geo.size.width, height: geo.size.height, alignment: .topLeading)
            .onChange(of: comments.map(\.id) + drafts.map(\.id)) { _, _ in track(comments, drafts) }
            .onAppear { track(comments, drafts) }
        }
    }

    private func pinMark(place: CommentLayer.Place, n: Int, status: CommentStatus?, draft: Bool, key: String, piopio: Bool = false) -> some View {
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
            Button { select(key) } label: { CommentPin(n: n, status: status, draft: draft, selected: selected == key, piopio: piopio) }
                .buttonStyle(.plain)
                .offset(x: (place.isArea ? place.point.x + place.size.width : place.point.x) - 4, y: place.point.y - 22)
                .accessibilityLabel("Comment \(n)")
        }
    }

    // MARK: Bubble

    @ViewBuilder private func bubble(for key: String) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            if let draft = center.drafts[draftsKey]?.first(where: { $0.id == key }) {
                // A new comment: what to change here.
                TextField("What should change here?", text: draftText(draft.id), axis: .vertical)
                    .textFieldStyle(.plain).font(.system(size: 12.5)).lineLimit(1...6)
                    .padding(.horizontal, 8).padding(.vertical, 6)
                    .background(RoundedRectangle(cornerRadius: 7).fill(Color.dsField))
                    .focused($typing)
                    .onSubmit { commitDraft(draft.id) }
                HStack {
                    Text("↩ Comment · ⌘↩ Send all").font(.system(size: 11)).foregroundStyle(Color.dsFg3)
                    Spacer()
                    Button("Delete") { removeDraft(draft.id) }.buttonStyle(.plain).font(.system(size: 11)).foregroundStyle(Color.dsFg3)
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
                if c.before != nil || c.after != nil { beforeAfter(c) }
                if c.status == .sent, c.thread.last?.by == .you {
                    HStack(spacing: 6) { ProgressView().controlSize(.mini); Text("Waiting for Piopio").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3) }
                }
                let pending = center.drafts[draftsKey]?.first { $0.parent == c.id }
                TextField(pending != nil ? "Your reply goes with the next send" : c.status == .question ? "Answer…" : "Reply…", text: $reply, axis: .vertical)
                    .textFieldStyle(.plain).font(.system(size: 12.5)).lineLimit(1...5)
                    .padding(.horizontal, 8).padding(.vertical, 6)
                    .background(RoundedRectangle(cornerRadius: 7).fill(Color.dsField))
                    .focused($typing)
                    .onSubmit { addReply(to: c) }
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
        .onExitCommand { escape(key) }
    }

    /// The crop as you sent it and the spot after Piopio's done answer, side by side; a click opens them large.
    private func beforeAfter(_ c: CommentInfo) -> some View {
        let shots = [(c.before, "Before"), (c.after?.path, "After")].compactMap { path, label in path.map { (URL(fileURLWithPath: $0), label) } }
        return HStack(alignment: .top, spacing: 6) {
            ForEach(Array(shots.enumerated()), id: \.offset) { i, shot in
                Button {
                    NotificationCenter.default.post(name: .viewFile, object: FileGroup(urls: shots.map(\.0), index: i))
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        // The whole crop, fitted in a fixed box that it doesn't size: a wide one (a full-width title) can't widen
                        // the bubble, and its pin, which may sit at one end, stays in sight.
                        Color.white.frame(height: 54).frame(maxWidth: .infinity)
                            .overlay { if let image = NSImage(contentsOf: shot.0) { Image(nsImage: image).resizable().aspectRatio(contentMode: .fit) } }
                            .clipped()
                        .clipShape(RoundedRectangle(cornerRadius: 5))
                        .overlay(RoundedRectangle(cornerRadius: 5).stroke(Color.dsLine, lineWidth: 0.5))
                        Text(shot.1).font(.system(size: 10.5)).foregroundStyle(Color.dsFg3)
                    }
                }
                .buttonStyle(.plain)
                .help("Open \(shot.1.lowercased()) larger")
            }
            if c.after == nil, c.status == .done { Text("After: when it's on the page").font(.system(size: 10.5)).foregroundStyle(Color.dsFg3).frame(maxWidth: .infinity, alignment: .leading) }
        }
    }

    // MARK: Tray

    @ViewBuilder private var tray: some View {
        let drafts = (center.drafts[draftsKey] ?? []).filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        let counts = CommentCounts.line(center.comments(refID, on: surface))
        HStack(spacing: 10) {
            if let problem {
                Text(problem).font(.system(size: 12)).foregroundStyle(Color.dsRed).lineLimit(2)
                Spacer()
            } else if !drafts.isEmpty {
                Text("\(drafts.count) \(drafts.count == 1 ? "draft" : "drafts")").font(.system(size: 12, weight: .semibold))
                TextField("A note for all…", text: Binding(get: { center.notes[draftsKey] ?? "" }, set: { center.notes[draftsKey] = $0 }))
                    .textFieldStyle(.plain).font(.system(size: 12))
                    .padding(.horizontal, 9).padding(.vertical, 5)
                    .background(RoundedRectangle(cornerRadius: 7).fill(Color.dsField))
                    .onSubmit { send() }
            } else if counts.open > 0 {
                Text(Self.countLine(counts)).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                Spacer()
                if counts.done > 0 { Button("Resolve done") { resolveDone() }.buttonStyle(.plain).font(.system(size: 12, weight: .semibold)) }
            } else {
                Text(layer.on ? "Click a spot or drag an area · ⌥-click adds it to your message · Esc to stop" : "Comment to point at what should change.")
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1).truncationMode(.tail)
                Spacer()
            }
            if !drafts.isEmpty {
                Button(sending ? "Sending…" : "Send \(drafts.count)") { send() }
                    .buttonStyle(PillStyle(kind: .primary, compact: true))
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(sending)
            }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 44)
    }

    /// "3 comments · 2 done · 1 waiting for you", the last part in bold.
    static func countLine(_ counts: (open: Int, done: Int, waiting: Int)) -> AttributedString {
        var line = AttributedString("\(counts.open) \(counts.open == 1 ? "comment" : "comments")")
        if counts.done > 0 { line += AttributedString(" · \(counts.done) done") }
        if counts.waiting > 0 {
            var waiting = AttributedString("\(counts.waiting) waiting for you")
            waiting.font = .system(size: 12, weight: .semibold)
            line += AttributedString(" · ") + waiting
        }
        return line
    }

    // MARK: List

    /// Every comment on this, open and resolved, over the page (71 S6).
    private var list: some View {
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
                            CommentPin(n: c.n, status: c.resolved ? nil : c.status, draft: false, selected: false, piopio: c.thread.first?.by == .piopio).scaleEffect(0.82)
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
        layer.onToggle = { layer.setOn(!layer.on); showList = false }
    }

    private func picked(_ pick: CommentLayer.Pick) async {
        if pick.alt { await addToMessage(pick); return }
        // A draft with nothing written yet is replaced by the new spot.
        center.drafts[draftsKey]?.removeAll { $0.parent == nil && $0.text.trimmingCharacters(in: .whitespaces).isEmpty }
        let n = nextNumber + (center.drafts[draftsKey] ?? []).filter { $0.parent == nil }.count
        let crop = await layer.crop(pick, number: n)
        let draft = DraftComment(id: "draft-\(UUID().uuidString.prefix(8))", text: "", anchor: pick.anchor, crop: crop, n: n)
        center.drafts[draftsKey, default: []].append(draft)
        selected = draft.id
        typing = true
    }

    /// ⌥-click (71 CV5): the element goes into the message you're writing, as a note on what it is and a picture of it,
    /// with no pin and no thread, for a question about it.
    private func addToMessage(_ pick: CommentLayer.Pick) async {
        let crop = await layer.crop(pick, number: 0)
        let name = ElementNote.name(pick.anchor)
        var added = [PendingAttachment(name: "\(name).txt", attachment: .text(name: "\(name).txt", mimeType: "text/plain", text: ElementNote.text(pick.anchor, on: surface)))]
        if let crop { added.append(PendingAttachment(name: "\(name).jpg", attachment: .image(name: "\(name).jpg", mimeType: "image/jpeg", data: crop.base64EncodedString()))) }
        thread.composerAttachments.append(contentsOf: added)
    }

    private func select(_ key: String) {
        selected = selected == key ? nil : key
        reply = ""
        typing = selected != nil
    }

    private func draftText(_ id: String) -> Binding<String> {
        Binding(get: { center.drafts[draftsKey]?.first { $0.id == id }?.text ?? "" }, set: { text in
            if let i = center.drafts[draftsKey]?.firstIndex(where: { $0.id == id }) { center.drafts[draftsKey]?[i].text = text }
        })
    }

    private func commitDraft(_ id: String) {
        if center.drafts[draftsKey]?.first(where: { $0.id == id })?.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true { removeDraft(id) }
        selected = nil
    }

    private func removeDraft(_ id: String) {
        center.drafts[draftsKey]?.removeAll { $0.id == id }
        if selected == id { selected = nil }
    }

    private func escape(_ id: String) {
        if let d = center.drafts[draftsKey]?.first(where: { $0.id == id }), d.text.trimmingCharacters(in: .whitespaces).isEmpty { removeDraft(id) }
        selected = nil
    }

    private func addReply(to c: CommentInfo) {
        let text = reply.trimmingCharacters(in: .whitespacesAndNewlines)
        center.drafts[draftsKey]?.removeAll { $0.parent == c.id }
        if !text.isEmpty { center.drafts[draftsKey, default: []].append(DraftComment(id: "reply-\(c.id)", parent: c.id, text: text, n: c.n)) }
        selected = nil
    }

    private func send() {
        let key = draftsKey
        let drafts = (center.drafts[key] ?? []).filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        guard !drafts.isEmpty, !sending else { return }
        sending = true
        problem = nil
        selected = nil
        let surface = surface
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

    private func resolveDone() {
        resolve(center.comments(refID, on: surface).filter { !$0.resolved && $0.status == .done }.map(\.id), true)
    }

    private func track(_ comments: [CommentInfo], _ drafts: [DraftComment]) {
        var anchors: [String: CommentAnchor] = [:]
        for c in comments { anchors[c.id] = c.anchor }
        for d in drafts { if let a = d.anchor { anchors[d.id] = a } }
        layer.track(anchors)
    }

    // MARK: Helpers

    /// The bubble beside its pin: to the right when it fits, else to the left; always inside the view.
    static func bubbleOffset(pin: CGPoint, size: CGSize) -> CGSize {
        let w: CGFloat = 262, h: CGFloat = 180
        var x = pin.x + 18
        if x + w > size.width - 8 { x = pin.x - w - 10 }
        x = min(max(8, x), max(8, size.width - w - 8))
        let y = min(max(8, pin.y - 10), max(8, size.height - h - 8))
        return CGSize(width: x, height: y)
    }

    static func statusWord(_ status: CommentStatus) -> String { CommentWords.status(status) }

    static func when(_ iso: String) -> String {
        guard let date = (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(iso)) ?? (try? Date.ISO8601FormatStyle().parse(iso)) else { return "" }
        let minutes = Int(Date.now.timeIntervalSince(date) / 60)
        if minutes < 1 { return "· just now" }
        if minutes < 60 { return "· \(minutes) min" }
        return "· " + date.formatted(date: .omitted, time: .shortened)
    }
}

/// The words for a comment's status.
enum CommentWords {
    static func status(_ status: CommentStatus) -> String {
        switch status {
        case .sent: "Sent"
        case .done: "Done"
        case .question: "Question"
        case .notDone: "Not done"
        }
    }
}

/// Before (71 DS3): the page as you sent your comments, over the page while it's on. Only once there's a send.
struct BeforeButton: View {
    let refID: String
    let surface: CommentSurface

    var body: some View {
        let center = ViewCenter.shared, key = ViewCenter.draftKey(refID, surface)
        if center.lastSend(refID, on: surface) != nil {
            let on = center.showingBefore.contains(key)
            Button { if on { center.showingBefore.remove(key) } else { center.showingBefore.insert(key) } } label: { Image(systemName: "clock.arrow.circlepath") }
                .buttonStyle(IconButtonStyle(on: on))
                .help(on ? "Back to the page as it is" : "Before: the page as you sent your comments")
                .accessibilityLabel(on ? "Hide before" : "Before")
        }
    }
}

/// The Comment button of a page's header: black while comment mode is on.
struct CommentButton: View {
    let layer: any CommentPage
    /// Only the icon, where the bar is full (the Browser's, beside the address).
    var compact = false
    var onToggle: () -> Void = {}

    var body: some View {
        Button {
            layer.setOn(!layer.on)
            onToggle()
        } label: {
            HStack(spacing: 5) {
                Image(systemName: "text.bubble").font(.system(size: 12))
                if !compact {
                    Text("Comment").font(.system(size: 12))
                    if layer.takesC { Text("C").font(.system(size: 11)).opacity(0.6) }
                }
            }
            .padding(.horizontal, compact ? 6 : 9).frame(height: 26)
            .foregroundStyle(layer.on ? Color.dsInvFg : Color.dsFg2)
            .background(RoundedRectangle(cornerRadius: 7).fill(layer.on ? Color.dsInv : Color.clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(layer.on ? "Stop commenting (Esc)" : "Comment: click a spot or drag an area to comment on it\(layer.takesC ? " (C in the page)" : ""); ⌥-click adds it to your message")
        .accessibilityLabel(layer.on ? "Stop commenting" : "Comment")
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
