import PiopioKit
import PiopioTranscript
import SwiftUI

// A section's page (docs/design/sections): Automations, Factories, the Library, Agents, Conversations and Projects share
// one frame, and each draws in it what it is. With nothing yet it's a question (`AskPage`); with content, a title and
// what's going on, one button, filters, then the section's own body.

/// The column a section's content sits in.
struct SectionPage<Actions: View, Content: View>: View {
    let title: String
    /// What's going on, in a line; empty for none.
    var state = ""
    /// Something waits for you: the line starts with its dot.
    var waits = false
    /// A quiet word beside the title: "Experimental".
    var tag: String?
    @ViewBuilder var actions: Actions
    @ViewBuilder var content: Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                SectionTitleRow(title: title, state: state, waits: waits, tag: tag) { actions }
                content
            }
            .padding(.horizontal, 40)
            .padding(.top, 44)
            .padding(.bottom, 90)
            .frame(maxWidth: 880, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Color.dsWin)
    }
}

/// The title, what's going on under it, and the section's one button.
struct SectionTitleRow<Actions: View>: View {
    let title: String
    var state = ""
    var waits = false
    var tag: String?
    @ViewBuilder var actions: Actions

    var body: some View {
        HStack(alignment: .top, spacing: 20) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    PageHeading(title)
                    if let tag { TitleTag(tag) }
                }
                if !state.isEmpty {
                    HStack(spacing: 7) {
                        if waits { WaitingDot().accessibilityHidden(true) }
                        Text(state).font(.system(size: 13)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.middle)
                    }
                }
            }
            Spacer(minLength: 0)
            HStack(spacing: 8) { actions }.fixedSize().padding(.top, 4)
        }
    }
}

/// A quiet word beside a page's title, for what's still changing.
struct TitleTag: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(Color.dsChip, in: Capsule())
            .fixedSize()
    }
}

/// A page's title: the one size and weight of them all.
struct PageHeading: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text).font(.system(size: 28, weight: .semibold)).tracking(-0.8).foregroundStyle(Color.dsFg)
            .accessibilityAddTraits(.isHeader)
    }
}

/// The row under the header: chips on the left, the rest on the right. In a narrow window, on two lines.
struct SectionFilters<Chips: View, Trailing: View>: View {
    @ViewBuilder var chips: Chips
    @ViewBuilder var trailing: Trailing

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                HStack(spacing: 6) { chips }.fixedSize()
                Spacer(minLength: 0)
                HStack(spacing: 12) { trailing }.fixedSize()
            }
            VStack(alignment: .leading, spacing: 10) {
                Flow(spacing: 6, lineSpacing: 6) { chips }
                HStack(spacing: 12) { trailing }
            }
        }
        .padding(.top, 22)
    }
}

/// The search field on a section's filter row.
struct SectionSearch: View {
    let prompt: String
    @Binding var text: String
    init(_ prompt: String, text: Binding<String>) { self.prompt = prompt; _text = text }

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3).accessibilityHidden(true)
            TextField("", text: $text, prompt: Text(prompt).foregroundStyle(Color.dsFg3)).textFieldStyle(.plain).font(.system(size: 13))
                .accessibilityLabel(prompt)
        }
        .padding(.horizontal, 10).frame(width: 200, height: 28)
        .background(Color.dsChip, in: RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous))
    }
}

/// A menu on the filter row, as plain text ("Recent", "All places").
struct SectionMenu<Items: View>: View {
    let title: String
    let help: String
    @ViewBuilder var items: Items

    var body: some View {
        Menu { items } label: {
            HStack(spacing: 4) {
                Text(title)
                Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold)).foregroundStyle(Color.dsFg3)
            }
            .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
        }
        .menuStyle(.button).buttonStyle(SelectorStyle()).menuIndicator(.hidden).fixedSize()
        .help(help)
    }
}

/// The name of a group of rows.
struct SectionGroupLabel: View {
    let text: String
    var waits = false
    init(_ text: String, waits: Bool = false) { self.text = text; self.waits = waits }

    var body: some View {
        HStack(spacing: 7) {
            if waits { WaitingDot().accessibilityHidden(true) }
            Text(text).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
        }
        .padding(.leading, 12).padding(.top, 24).padding(.bottom, 6)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// Said in place of the rows when there are none to show.
struct SectionNothing: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text).font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.leading, 12).padding(.top, 24)
    }
}

extension View {
    /// A row of a section: no box and no line, a grey ground under the pointer.
    func sectionRow(height: CGFloat = 56, on: Bool = false) -> some View { modifier(SectionRowChrome(height: height, on: on)) }

    /// A card on a section's page: the New conversation box's surface.
    func softCard(hovering: Bool = false) -> some View {
        background(Color.dsCard, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(hovering ? Color.dsFg3 : Color.dsLine, lineWidth: 1))
            .shadow(color: .black.opacity(0.04), radius: 1, y: 1)
            .shadow(color: .black.opacity(0.04), radius: 12, y: 8)
    }

    /// The line at the foot of an empty page, with its links in it.
    func askFoot() -> some View {
        font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.top, 16).padding(.leading, 12)
    }
}

/// Under an empty page's foot, past a hairline: when the neighbouring kind fits better (an agent's page says when an
/// automation is enough, and the other way round), with the way to make one.
struct AskCrossLink: View {
    let text: String
    let link: String
    let help: String
    let action: () -> Void
    init(_ text: String, link: String, help: String = "", action: @escaping () -> Void) { self.text = text; self.link = link; self.help = help; self.action = action }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Rectangle().fill(Color.dsLine).frame(height: 0.5)
            HStack(spacing: 4) {
                Text(text)
                TextLink(link, help: help, action: action)
            }
            .padding(.leading, 12)
        }
        .font(.system(size: 13)).foregroundStyle(Color.dsFg2).padding(.top, 10)
    }
}

private struct SectionRowChrome: ViewModifier {
    let height: CGFloat
    let on: Bool
    @State private var hovering = false

    func body(content: Content) -> some View {
        content
            .padding(.horizontal, 12).frame(height: height)
            .background(on || hovering ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .contentShape(Rectangle())
            .onHover { hovering = $0 }
    }
}
