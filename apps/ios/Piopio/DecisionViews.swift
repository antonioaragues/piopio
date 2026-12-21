import PiopioKit
import PiopioPhoneKit
import SwiftUI

/// Exactly what's asked, as plain text: nothing in it becomes a link or a button (docs/spec/57 §7).
struct DecisionContent: View {
    let content: Decision.Content

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !content.body.isEmpty {
                if content.type == .command {
                    Text(verbatim: content.body).font(.callout.monospaced()).textSelection(.enabled)
                        .padding(.horizontal, 12).padding(.vertical, 10).frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.code, in: .rect(cornerRadius: 10))
                } else {
                    Text(verbatim: content.body).font(.callout).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            if let place = content.where { Text(verbatim: "In \(place)").font(.footnote).foregroundStyle(Color.fg2) }
        }
    }
}

/// The tray above the composer: the whole content, the answers a phone may give, and what stays on the Mac.
struct DecisionTray: View {
    let decision: Decision
    let position: String?
    @Environment(PhoneStore.self) private var store
    @State private var contentHeight: CGFloat = 0
    @State private var opened: Set<String> = []

    var body: some View {
        let card = DecisionCard(decision)
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                NeedsYouDot()
                Text(verbatim: decision.title).font(.callout.weight(.semibold))
                Spacer()
                if let position { Text(position).font(.footnote).foregroundStyle(Color.fg2) }
            }
            // All of it, scrolling when it's long: you approve what you saw.
            ScrollView { DecisionContent(content: decision.content).onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 } }
                .frame(height: min(contentHeight, 260)).scrollBounceBehavior(.basedOnSize)
            ForEach(evidence(card), id: \.self) { item in
                Button { opened.insert(item) } label: { Label(item, systemImage: opened.contains(item) ? "checkmark" : "doc.text") }.buttonStyle(InkButton(height: 44))
            }
            Group {
                if card.isAllowDeny { HStack(spacing: 8) { buttons(card) } } else { VStack(spacing: 8) { buttons(card) } }
            }
            .disabled(store.answering.contains(decision.id))
            if let macOnly = card.macOnly { Text(verbatim: macOnly).font(.footnote).foregroundStyle(Color.fg2).frame(maxWidth: .infinity) }
        }
        .padding(14)
    }

    private func buttons(_ card: DecisionCard) -> some View {
        ForEach(card.buttons) { a in
            Button { Task { await store.answer(decision, a) } } label: { Text(verbatim: a.label) }
                .buttonStyle(InkButton(primary: a.role == .allow))
                .disabled(!card.unopened(a, opened: opened).isEmpty)
        }
    }

    private func evidence(_ card: DecisionCard) -> [String] {
        card.answers.flatMap { $0.needsOpen ?? [] }.reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
    }
}
