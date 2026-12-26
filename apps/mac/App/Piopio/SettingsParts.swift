import PiopioKit
import SwiftUI

// The list-page pattern every Settings page shares (design handoff "Settings › Connectors, Chat, MCP servers,
// Extensions, This Mac & cloud", after Models): a header with a one-line summary and one add button, cards that show
// only what you have, rows that push a detail page, adding in a sheet, editing on the detail page.

/// Every Settings page starts with this, empty or not: title (20 bold), one line (13 fg2) and the page's actions
/// top-right. The line is the page's status when there's something to count ("2 connected · used by…"), else one
/// sentence on what the page is for, or nothing when its first row says it.
struct SettingsHeader<Actions: View>: View {
    let title: String
    var summary: String?
    @ViewBuilder var actions: Actions

    var body: some View {
        HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.system(size: 20, weight: .bold)).tracking(-0.3)
                if let summary, !summary.isEmpty { Text(summary).font(.system(size: 13)).foregroundStyle(Color.dsFg2) }
            }
            Spacer()
            HStack(spacing: 8) { actions }
        }
        .padding(.bottom, 20)
    }
}

extension SettingsHeader where Actions == EmptyView {
    init(title: String, summary: String? = nil) { self.init(title: title, summary: summary) { EmptyView() } }
}

/// "+ Add …": the page's one primary button (black capsule), always top-right in the header, on empty pages too.
struct AddButton: View {
    let title: String
    let action: () -> Void
    var body: some View {
        Button(action: action) { Label(title, systemImage: "plus").font(.system(size: 12, weight: .semibold)) }
            .buttonStyle(PillStyle(kind: .primary))
    }
}

/// A card's title (13 semibold) with an optional trailing link or note.
struct CardTitle<Trailing: View>: View {
    let title: String
    var detail: String?
    @ViewBuilder var trailing: Trailing

    var body: some View {
        HStack(spacing: 6) {
            Text(title).font(.system(size: 13, weight: .semibold))
            if let detail { Text(detail).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            Spacer()
            trailing
        }
        .padding(.bottom, 7)
    }
}

extension CardTitle where Trailing == EmptyView {
    init(_ title: String, detail: String? = nil) { self.init(title: title, detail: detail) { EmptyView() } }
}

/// The hairline between rows; inset to the text when rows have a tile. Rows in a `ListCard` reach 14pt past the
/// card on both sides (their padding), so a divider stops 14pt short on the right and never starts before 14: it
/// ends where the card's own top and bottom lines end.
struct RowDivider: View {
    var inset: CGFloat = 62
    var body: some View { Rectangle().fill(Color.dsLine).frame(height: 0.5).padding(.leading, max(inset, 14)).padding(.trailing, 14) }
}

/// Fine print (12 fg2) under or beside what it's about. fg2, not fg3: it says what a choice does (ux-ui audit 2026-12-12).
struct FinePrint: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { Text(text).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
}

/// A small capsule badge: where something is used, a version, "Soon".
struct SettingsBadge: View {
    let text: String
    var tint: Color?
    init(_ text: String, tint: Color? = nil) { self.text = text; self.tint = tint }
    var body: some View {
        Text(text).font(.system(size: 12)).foregroundStyle(Color.dsFg3)
    }
}

/// The one tile Settings rows use (settings review 2026-12-13 §5): a rounded square in the chip grey, 34pt in a row and
/// 48 on a detail page, with a symbol, letters, or an agent's avatar (on yolk, the agents' color). Every named tile
/// (MemoryTile, LetterTile, ConnectorTile, ProviderTile…) draws through it, so they can't drift apart again.
struct SettingsTile: View {
    enum Content {
        case symbol(String)
        case letters(String)
        case avatar(String)
    }

    let content: Content
    var size: CGFloat = 34

    init(_ content: Content, size: CGFloat = 34) {
        self.content = content
        self.size = size
    }

    var body: some View {
        Group {
            switch content {
            case .symbol(let name):
                Image(systemName: name).font(.system(size: size * 0.42, weight: .semibold)).foregroundStyle(Color.dsFg2)
            case .letters(let text):
                Text(text).font(.system(size: text.count > 2 ? size * 0.28 : size * 0.34, weight: .semibold)).foregroundStyle(Color.dsFg2)
            case .avatar(let avatar):
                AvatarGlyph(avatar: avatar, size: size * 0.55, color: .dsFg)
            }
        }
        .frame(width: size, height: size)
        .background(isAvatar ? Color.dsYolkSoft : Color.dsChip, in: RoundedRectangle(cornerRadius: size * 0.26, style: .continuous))
    }

    private var isAvatar: Bool { if case .avatar = content { true } else { false } }
}

/// A tile with letters (servers, packages, apps without a symbol).
struct LetterTile: View {
    let text: String
    var color: Color
    var size: CGFloat = 34
    var body: some View { SettingsTile(.letters(text), size: size) }

    /// "playwright" → "PW", "@mario/pi-review" → "PR".
    static func initials(_ name: String) -> String {
        let base = name.split(separator: "/").last.map(String.init) ?? name
        let words = base.split(whereSeparator: { !$0.isLetter && !$0.isNumber })
        if words.count >= 2 { return words.prefix(2).compactMap(\.first).map(String.init).joined().uppercased() }
        return String(base.filter { $0.isLetter || $0.isNumber }.prefix(2)).uppercased()
    }
}

/// One row of a list page: 34pt tile, name, subtitle, optional badge, chevron. The whole row opens its page. `dot` is
/// only for something that needs you (amber); a working thing gets no dot.
struct SettingsListRow<Tile: View, Subtitle: View, Trailing: View>: View {
    let name: String
    var dot: Color?
    var highlighted = false
    let open: () -> Void
    @ViewBuilder var tile: Tile
    @ViewBuilder var subtitle: Subtitle
    @ViewBuilder var trailing: Trailing

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                tile
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 6) {
                        Text(name).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(1)
                        if let dot { Circle().fill(dot).frame(width: 6, height: 6) }
                    }
                    subtitle.font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                }
                Spacer(minLength: 12)
                trailing
                Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3)
            }
            .padding(.horizontal, 14).frame(minHeight: 56)
            .background(highlighted ? Color.dsAccentSoft : .clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(HoverRowStyle())
    }
}

/// A detail page pushed inside Settings: back link, 48pt tile header with a status line, cards, and a footer with what
/// removing it does and the remove button.
struct SettingsDetail<Tile: View, Status: View, Actions: View, Content: View>: View {
    let back: String
    let title: String
    let goBack: () -> Void
    var footer: String?
    var remove: String?
    var onRemove: () -> Void = {}
    @ViewBuilder var tile: Tile
    @ViewBuilder var status: Status
    @ViewBuilder var actions: Actions
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: goBack) { Label(back, systemImage: "chevron.left").font(.system(size: 12)) }
                .buttonStyle(.plain).foregroundStyle(Color.accentColor).padding(.bottom, 14)
            HStack(spacing: 14) {
                tile
                VStack(alignment: .leading, spacing: 3) {
                    Text(title).font(.system(size: 20, weight: .bold)).lineLimit(1)
                    status.font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                }
                Spacer()
                HStack(spacing: 8) { actions }
            }
            .padding(.bottom, 18)
            VStack(alignment: .leading, spacing: 20) { content }
            if footer != nil || remove != nil {
                Rectangle().fill(Color.dsLine).frame(height: 0.5).padding(.top, 22)
                HStack(alignment: .center) {
                    if let footer { FinePrint(footer) }
                    Spacer(minLength: 12)
                    if let remove {
                        Button(action: onRemove) { Text(remove).font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsRed) }
                            .buttonStyle(PillStyle(compact: true))
                    }
                }
                .padding(.top, 12)
            }
        }
    }
}

/// "● Running": a status dot and its words.
struct StatusText: View {
    let color: Color
    let text: String
    var body: some View {
        Text(text)
    }
}

/// Something found on this Mac or in another app, in a hairline box.
struct FoundCard<Actions: View>: View {
    let title: String
    let detail: String
    @ViewBuilder var actions: Actions

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 13, weight: .semibold))
                Text(detail).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
            }
            Spacer()
            actions
        }
        .padding(.horizontal, 14).frame(minHeight: 56)
        .frame(maxWidth: .infinity)
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
    }
}

/// Runs / Asks first / Off for a connector's capability (c2, c4).
struct PermissionMenu: View {
    let permission: ConnectorPermission
    var choices: [ConnectorPermission] = ConnectorPermission.allCases
    let set: (ConnectorPermission) -> Void

    static func title(_ p: ConnectorPermission) -> String {
        switch p {
        case .runs: "Runs"
        case .ask: "Asks first"
        case .off: "Off"
        }
    }


    var body: some View {
        Menu {
            ForEach(choices, id: \.self) { p in
                Button { set(p) } label: {
                    if p == permission { Label(Self.title(p), systemImage: "checkmark") } else { Text(Self.title(p)) }
                }
            }
        } label: {
            HStack(spacing: 5) {
                Text(Self.title(permission)).font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg)
                Image(systemName: "chevron.down").font(.system(size: 8, weight: .bold)).foregroundStyle(Color.dsFg3)
            }
            .padding(.horizontal, 9).frame(height: 24)
            .background(Color.dsChip, in: Capsule())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
    }
}

/// The one settings row: a title (13) and an optional subtitle (11.5 fg2: it explains the choice) on the left, its control on the right.
struct SettingRow<Control: View>: View {
    let title: String
    var subtitle: String?
    var subtitleColor: Color = .dsFg2
    var last = false
    @ViewBuilder var control: Control

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.system(size: 13))
                    if let subtitle { Text(subtitle).font(.system(size: 12)).foregroundStyle(subtitleColor).fixedSize(horizontal: false, vertical: true) }
                }
                Spacer(minLength: 16)
                control
            }
            .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 46)
            if !last { RowDivider(inset: 14) }
        }
    }
}

/// A `SettingRow` with a switch.
struct ToggleRow: View {
    let title: String
    var subtitle: String?
    var subtitleColor: Color = .dsFg2
    var last = false
    @Binding var isOn: Bool

    var body: some View {
        SettingRow(title: title, subtitle: subtitle, subtitleColor: subtitleColor, last: last) {
            Toggle("", isOn: $isOn).toggleStyle(.switch).controlSize(.small).labelsHidden()
        }
    }
}

/// "Moved “hook-lint” to the Trash · Undo", at the foot of a page for a few seconds.
struct UndoToast: View {
    let text: String
    let undo: () -> Void
    let dismiss: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Text(text).font(.system(size: 13)).foregroundStyle(Color.dsInvFg).lineLimit(1).truncationMode(.middle)
            Button("Undo", action: undo).buttonStyle(.plain).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsInvFg)
            Button(action: dismiss) { Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.dsInvFg.opacity(0.7)) }
                .buttonStyle(.plain).accessibilityLabel("Dismiss")
        }
        .padding(.horizontal, 16).frame(height: 38)
        .background(Capsule().fill(Color.dsInv))
        .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
    }
}

/// A hook, skill or subagent that just went to the Trash.
struct TrashedItem: Equatable {
    let name: String
    /// What `trash.restore` takes.
    let undo: String
}

extension View {
    /// The toast that undoes a move to the Trash, under the list it left, for 10 seconds.
    func undoesTrash(_ item: Binding<TrashedItem?>, engine: EngineController, restored: @escaping () async -> Void) -> some View {
        modifier(TrashUndo(item: item, engine: engine, restored: restored))
    }
}

private struct TrashUndo: ViewModifier {
    @Binding var item: TrashedItem?
    let engine: EngineController
    let restored: () async -> Void
    @State private var problem: String?

    func body(content: Content) -> some View {
        VStack(spacing: 0) {
            content
            // In its own room: over the list it would cover the note under it.
            if let trashed = item {
                UndoToast(text: "Moved “\(trashed.name)” to the Trash") { undo(trashed) } dismiss: { item = nil }
                    .padding(.top, 14).frame(maxWidth: .infinity)
                    .transition(.opacity)
                    .id(trashed.undo)
            }
        }
            .animation(.easeOut(duration: 0.2), value: item)
            .task(id: item) {
                guard item != nil else { return }
                try? await Task.sleep(for: .seconds(10))
                if !Task.isCancelled { item = nil }
            }
            .alert("Couldn't undo that", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
                Button("OK", role: .cancel) {}
            } message: { Text(problem ?? "") }
    }

    private func undo(_ trashed: TrashedItem) {
        item = nil
        Task {
            do { try await engine.restoreTrashed(trashed.undo) }
            catch { problem = (error as? EngineError)?.message ?? error.localizedDescription }
            await restored()
        }
    }
}
