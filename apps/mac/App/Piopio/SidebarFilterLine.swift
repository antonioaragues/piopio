import PiopioKit
import SwiftUI

/// The filter centred on the hairline under the sidebar's pages (docs/design/sidebar-filter): it takes no height. A small
/// grey icon opens what the lists show; with filters on it turns dark and says how many, never in words, so nothing
/// piles up on the line. The menu starts with Clear Filters then, and what's on is what has a ✓. Filter by Name (⌥⌘F)
/// opens the line into a field in the same space, nothing under it moves, and the filters still apply.
struct SidebarFilterLine: View {
    @Binding var filter: SidebarFilter
    @Binding var query: String
    @Binding var byName: Bool
    var focused: FocusState<Bool>.Binding
    /// What matches the query, across the lists.
    let found: Int
    private var areas: AreaSet { Areas.shared.set }

    /// The icon's and the field's height: both sit centred on the line.
    static let iconHeight: CGFloat = 18
    static let fieldHeight: CGFloat = 24

    var body: some View {
        if byName { field } else { icon }
    }

    // MARK: The icon

    private var icon: some View {
        Menu { menuItems } label: { mark(size: 10, height: Self.iconHeight) }
            .menuStyle(.button)
            .menuIndicator(.hidden)
            .buttonStyle(.plain)
            .fixedSize()
            .help(help)
            .accessibilityLabel("Sidebar filters")
            .accessibilityValue(filter.isStandard ? "None on" : filter.changes.joined(separator: ", "))
    }

    /// The filter glyph, and with filters on how many, on the ink colour: on the line and at the field's start.
    private func mark(size: CGFloat, height: CGFloat) -> some View {
        let on = filter.count > 0
        return HStack(spacing: 3) {
            Image(systemName: "line.3.horizontal.decrease").font(.system(size: size, weight: .semibold))
            if on { Text("\(filter.count)").font(.system(size: 11, weight: .semibold)).monospacedDigit() }
        }
        .foregroundStyle(on ? Color.dsInvFg : Color.dsFg2)
        .padding(.horizontal, on ? 7 : 6)
        .frame(height: height)
        // The sidebar's own grey cuts the line where it sits.
        .background(on ? Color.dsInv : Color.dsSide, in: Capsule())
        .contentShape(Capsule())
    }

    private var help: String {
        filter.isStandard ? "Filters" : "Filters: \(filter.changes.joined(separator: ", "))"
    }

    @ViewBuilder private var menuItems: some View {
        if !filter.isStandard {
            Button("Clear Filters") { filter = .standard }
            Divider()
        }
        Button("Filter by Name") { start() }.keyboardShortcut("f", modifiers: [.command, .option])
        Divider()
        Section("Show") {
            if areas.showsAgents { Toggle("Agents", isOn: $filter.showsAgents) }
            if areas.showsProjects { Toggle("Projects", isOn: $filter.showsProjects) }
            if areas.showsChats { Toggle("Conversations", isOn: $filter.showsChats) }
        }
        Section("Status") {
            Picker("Status", selection: $filter.status) {
                Text("Everything").tag(SidebarFilter.Status.everything)
                Text("Needs You").tag(SidebarFilter.Status.needsYou)
                Text("Working Now").tag(SidebarFilter.Status.working)
            }
            .pickerStyle(.inline).labelsHidden()
        }
        Section("Updated") {
            Picker("Updated", selection: $filter.updated) {
                Text("In the Last 3 Days").tag(SidebarFilter.Updated.threeDays)
                Text("In the Last Week").tag(SidebarFilter.Updated.week)
                Text("Any Time").tag(SidebarFilter.Updated.anyTime)
            }
            .pickerStyle(.inline).labelsHidden()
        }
    }

    // MARK: The field

    private var field: some View {
        HStack(spacing: 6) {
            // While you type, the filters still apply: the field keeps their mark, dark with how many when any is on.
            mark(size: 9.5, height: 16).help(help)
            TextField("Filter the sidebar", text: $query)
                .textFieldStyle(.plain)
                .font(.system(size: 12.5))
                .focused(focused)
                .onExitCommand { stop() }
                .accessibilityLabel("Filter the sidebar by name")
            if !query.trimmingCharacters(in: .whitespaces).isEmpty {
                Text("\(found)").font(.system(size: 11)).foregroundStyle(Color.dsFg2).monospacedDigit()
                    .accessibilityLabel(found == 1 ? "1 found" : "\(found) found")
            }
            Menu { menuItems } label: {
                Image(systemName: "ellipsis").font(.system(size: 11, weight: .medium)).foregroundStyle(Color.dsFg2)
                    .frame(width: 18, height: 18).contentShape(Rectangle())
            }
            .menuStyle(.button).menuIndicator(.hidden).buttonStyle(.plain).fixedSize()
            .help("Filters").accessibilityLabel("Sidebar filters")
            Button { stop() } label: {
                Image(systemName: "xmark.circle.fill").font(.system(size: 13)).foregroundStyle(Color.dsFg3)
            }
            .buttonStyle(.plain)
            .help("Stop filtering (esc)")
            .accessibilityLabel("Stop filtering")
        }
        .padding(.leading, 4).padding(.trailing, 5)
        .frame(height: Self.fieldHeight)
        .background(Color.dsCard, in: RoundedRectangle(cornerRadius: Self.fieldHeight / 2, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: Self.fieldHeight / 2, style: .continuous).strokeBorder(Color.dsFg3.opacity(0.6), lineWidth: 1) }
        .shadow(color: .black.opacity(0.06), radius: 4, y: 1)
    }

    private func start() {
        byName = true
        DispatchQueue.main.async { focused.wrappedValue = true }
    }

    private func stop() {
        query = ""
        byName = false
        focused.wrappedValue = false
    }
}

extension Notification.Name {
    /// View › Filter Sidebar (⌥⌘F): the sidebar shows if it was hidden, and its filter line opens into a field.
    static let filterSidebar = Notification.Name("piopio.filterSidebar")
    /// After the sidebar is on screen: open the field.
    static let focusSidebarFilter = Notification.Name("piopio.focusSidebarFilter")
}
