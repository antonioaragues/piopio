import AppKit
import PiopioKit
import SwiftUI

// A factory's draft made by asking (docs/spec/56 §5.4): what it takes, its stations, its limits and where it runs, with
// Review Draft, Try one issue and Undo. Nothing runs from here: a trial (SF21) and turning it on are on its page (SF19). Once it's on, the card opens it;
// once it's gone, one line says so.

public final class FactoryDraftCardModel: @unchecked Sendable {
    public enum State: Sendable { case draft, on, gone }
    let draft: FactoryDraft
    let state: State
    var onAction: (@MainActor (TranscriptAction) -> Void)?

    init(draft: FactoryDraft, state: State) {
        self.draft = draft
        self.state = state
    }

    static let width: CGFloat = 440
    private var cachedHeight: (width: CGFloat, height: CGFloat)?

    @MainActor func height(for width: CGFloat) -> CGFloat {
        if let c = cachedHeight, c.width == width { return c.height }
        let host = NSHostingController(rootView: FactoryDraftCardView(model: self))
        let h = ceil(host.sizeThatFits(in: CGSize(width: width, height: 2000)).height)
        cachedHeight = (width, h)
        return h
    }

    /// "GitHub issues labeled bug, and its queue · 7 matched when it was made".
    var takes: String {
        guard let label = draft.label else { return draft.schedule.map { "Its own work \($0), and what you put in its queue" } ?? "What you put in its queue" }
        let source = "GitHub issues labeled \(label)\(draft.schedule.map { ", its own work \($0)" } ?? ""), and its queue"
        guard let n = draft.matches else { return source }
        return "\(source) · \(n) matched when it was made"
    }

    var limits: String {
        "\(draft.atOnce == 1 ? "1 job at a time" : "\(draft.atOnce) at once") · \(Self.usd(draft.perJobUsd)) a job, \(Self.usd(draft.perDayUsd)) a day"
    }

    static func usd(_ v: Double) -> String { v.rounded() == v ? "$\(Int(v))" : String(format: "$%.2f", v) }
}

final class FactoryDraftCardAttachment: NSTextAttachment, @unchecked Sendable {
    let model: FactoryDraftCardModel

    init(model: FactoryDraftCardModel) {
        self.model = model
        super.init(data: nil, ofType: nil)
        allowsTextAttachmentView = true
        image = NSImage(size: NSSize(width: 1, height: 1))
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func viewProvider(for parentView: NSView?, location: NSTextLocation, textContainer: NSTextContainer?) -> NSTextAttachmentViewProvider? {
        let p = FactoryDraftCardViewProvider(textAttachment: self, parentView: parentView, textLayoutManager: textContainer?.textLayoutManager, location: location)
        p.tracksTextAttachmentViewBounds = true
        return p
    }
}

final class FactoryDraftCardViewProvider: NSTextAttachmentViewProvider {
    override func loadView() {
        let model = (textAttachment as! FactoryDraftCardAttachment).model
        view = MainActor.assumeIsolated { ArrowHostingView(rootView: FactoryDraftCardView(model: model)) }
    }

    override func attachmentBounds(for attributes: [NSAttributedString.Key: Any], location: NSTextLocation, textContainer: NSTextContainer?, proposedLineFragment: CGRect, position: CGPoint) -> CGRect {
        let model = (textAttachment as! FactoryDraftCardAttachment).model
        let width = min(model.state == .gone ? 560 : FactoryDraftCardModel.width, textContainer?.size.width ?? proposedLineFragment.width)
        let height = MainActor.assumeIsolated { model.height(for: width) }
        return CGRect(x: 0, y: -4, width: width, height: height)
    }
}

struct FactoryDraftCardView: View {
    let model: FactoryDraftCardModel
    private var d: FactoryDraft { model.draft }

    var body: some View {
        if model.state == .gone { gone } else { card }
    }

    private func color(_ c: NSColor) -> Color { Color(nsColor: c) }

    private var gone: some View {
        (Text("Discarded. ") + Text("\(d.name) is gone.").foregroundColor(color(DS.fg2)))
            .font(.system(size: 12)).foregroundStyle(color(DS.fg)).lineLimit(1)
            .padding(.horizontal, 12).padding(.vertical, 8)
            .background(color(DS.bubble), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .fixedSize(horizontal: true, vertical: false)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 3) {
                Text(model.state == .draft ? "New factory · draft" : "Factory").font(.system(size: 12, weight: .semibold)).foregroundStyle(color(DS.accent))
                Text(d.name).font(.system(size: 15, weight: .semibold)).foregroundStyle(color(DS.fg)).lineLimit(2)
            }
            .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .bottom) { Rectangle().fill(color(DS.line)).frame(height: 0.5) }
            Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 12, verticalSpacing: 8) {
                line("Project", d.project)
                line("Takes", model.takes)
                line("Line", d.stations.joined(separator: " · "))
                line("Asks you", "To approve each brief, and to merge")
                line("Limits", model.limits)
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
            HStack(spacing: 7) {
                Text(model.state == .draft ? "Nothing runs until you activate it" : "It's on · this Mac, while it's awake")
                    .font(.system(size: 12)).foregroundStyle(color(DS.fg2)).lineLimit(1)
            }
            .padding(.horizontal, 16).padding(.vertical, 9)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(color(AutomationCardView.strip))
            HStack(spacing: 8) {
                Button { act(.openFactory(id: d.id)) } label: {
                    Text(model.state == .draft ? "Review Draft" : "Open Factory").font(.system(size: 12, weight: .medium)).foregroundStyle(color(DS.invfg))
                        .padding(.horizontal, 12).frame(height: 28)
                        .background(color(DS.inv), in: RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if model.state == .draft {
                    Button { act(.tryFactory(id: d.id)) } label: {
                        Text("Try One Issue…").font(.system(size: 12, weight: .medium)).foregroundStyle(color(DS.fg))
                            .padding(.horizontal, 12).frame(height: 28)
                            .overlay(RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous).strokeBorder(color(DS.fg).opacity(0.14)))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help("A real run of one issue on this Mac, which publishes nothing")
                    Button { act(.discardFactory(id: d.id)) } label: {
                        Text("Undo").font(.system(size: 12, weight: .medium)).foregroundStyle(color(DS.fg))
                            .padding(.horizontal, 12).frame(height: 28)
                            .overlay(RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous).strokeBorder(color(DS.fg).opacity(0.14)))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .help("Discard the draft, and its trial if it has one")
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12).padding(.vertical, 10)
            .overlay(alignment: .top) { Rectangle().fill(color(DS.line)).frame(height: 0.5) }
        }
        .background(color(DS.card), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Color.black.opacity(0.1), lineWidth: 0.5))
        .shadow(color: .black.opacity(0.04), radius: 4, y: 2)
        .padding(.bottom, 1)
    }

    @ViewBuilder private func line(_ label: String, _ value: String) -> some View {
        GridRow {
            Text(label).font(.system(size: 13)).foregroundStyle(color(DS.fg3)).frame(width: 84, alignment: .leading)
            Text(value).font(.system(size: 13)).foregroundStyle(color(DS.fg)).lineLimit(3).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func act(_ action: TranscriptAction) {
        MainActor.assumeIsolated { model.onAction?(action) }
    }
}

extension ItemRenderer {
    /// The factories that exist (`true`: still a draft), or nil until the app says: then the card reads as it was made.
    func factoryDraftState(_ id: String) -> FactoryDraftCardModel.State {
        guard let factories else { return .draft }
        return factories[id].map { $0 ? .draft : .on } ?? .gone
    }

    func factoryDraftCard(_ d: FactoryDraft) -> NSAttributedString {
        let state = factoryDraftState(d.id)
        if compact { return note("\(state == .gone ? "Discarded" : "New factory") · \(d.name)") }
        return attachmentParagraph(FactoryDraftCardAttachment(model: FactoryDraftCardModel(draft: d, state: state)), spacing: 14)
    }
}
