import PiopioKit
import PiopioTranscript
import SwiftUI

/// Something that waits, in Home's box as a token (docs/spec/59 §2.2). It stays if you answer it meanwhile, and says so.
struct AskingItem: Identifiable, Equatable {
    /// The row's id.
    let id: String
    let about: AboutWaiting
    /// Whether a conversation can change it, or only read it (WC12).
    let changes: Bool
}

extension NeedsYouEntry {
    @MainActor func asking(_ engine: EngineController) -> AskingItem {
        if let d = decision {
            // The engine writes its content, as it waits when you send.
            return AskingItem(id: id, about: AboutWaiting(id: d.id, title: d.row), changes: d.content.fields?.contains { $0.editable == true } ?? false)
        }
        let source = NeedsYouText.source(self, engine: engine)
        let title = kind == .runFailed ? NeedsYouText.title(self, engine: engine) : "\(source) \(NeedsYouText.what(self))"
        return AskingItem(id: id, about: AboutWaiting(id: id, title: title, text: NeedsYouText.content(self) ?? title), changes: false)
    }
}

extension EngineController {
    func toggleAsking(_ entry: NeedsYouEntry) {
        if asking.contains(where: { $0.id == entry.id }) { asking.removeAll { $0.id == entry.id } } else { asking.append(entry.asking(self)) }
    }

    func conversationTitle(_ id: String) -> String? { (threads + buildSessions).first { $0.ref.id == id }?.title }
}

/// What the box says while there are tokens in it.
struct AskingWords {
    let placeholder: String
    let line: String

    init(_ items: [AskingItem], waiting: [NeedsYouEntry]) {
        let still = Set(waiting.map(\.id))
        let open = items.filter { still.contains($0.id) }
        let changes = open.filter(\.changes).count
        let these = open.count == 1 ? "this" : "these \(open.count)"
        guard !open.isEmpty else {
            placeholder = "Ask anything…"
            line = items.count == 1 ? "It doesn't wait any more, so Piopio can't change it" : "They don't wait any more, so Piopio can't change them"
            return
        }
        placeholder = changes > 0 ? "Ask about \(these), or say what to change…" : "Ask about \(these)…"
        let can = changes == 0 ? "" : changes < open.count ? " and can change \(changes) of them" : open.count == 1 ? " and can change it" : " and can change them"
        line = "Piopio reads \(these)\(can) · nothing goes out until you say so here"
    }
}

struct AskingTokens: View {
    let engine: EngineController

    var body: some View {
        let still = Set(engine.needsYou.map(\.id))
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(engine.asking) { a in
                    HStack(spacing: 6) {
                        if still.contains(a.id) { WaitingDot() } else { Circle().fill(Color.dsFg3).frame(width: 6, height: 6) }
                        // Its own text, so a long title is cut and this isn't.
                        HStack(spacing: 0) {
                            Text(verbatim: a.about.title).foregroundStyle(still.contains(a.id) ? Color.dsFg : Color.dsFg2).lineLimit(1).truncationMode(.tail).frame(maxWidth: 230, alignment: .leading).fixedSize(horizontal: true, vertical: false)
                            if !still.contains(a.id) { Text(" · answered").foregroundStyle(Color.dsFg3).fixedSize() }
                        }
                        .font(.system(size: 12.5))
                        Button { engine.asking.removeAll { $0.id == a.id } } label: { Image(systemName: "xmark").font(.system(size: 8, weight: .semibold)).foregroundStyle(Color.dsFg3).frame(width: 16, height: 16).contentShape(Rectangle()) }
                            .buttonStyle(.plain).help("Remove from your question").accessibilityLabel("Remove \(a.about.title) from your question")
                    }
                    .padding(.leading, 10).padding(.trailing, 6).frame(height: 30)
                    .background(Color.dsChip, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .help(a.about.title)
                }
            }
        }
    }
}

/// On each waiting row: puts it in Home's box, or takes it out.
struct AskAboutButton: View {
    let engine: EngineController
    let entry: NeedsYouEntry

    var body: some View {
        let on = engine.asking.contains { $0.id == entry.id }
        let label = on ? "Remove from your question" : "Ask about this"
        Button {
            withAnimation(.snappy(duration: 0.18)) { engine.toggleAsking(entry) }
            if !on { NotificationCenter.default.post(name: .focusHome, object: nil) }
        } label: {
            Image(systemName: on ? "bubble.left.fill" : "bubble.left").font(.system(size: 13))
                .foregroundStyle(on ? Color.dsFg : Color.dsFg3)
                .frame(width: 28, height: 28).contentShape(Rectangle())
        }
        .buttonStyle(.plain).help(label).accessibilityLabel(label)
    }
}
