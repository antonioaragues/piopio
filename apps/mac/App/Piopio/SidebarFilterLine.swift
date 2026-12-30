import PiopioKit
import SwiftUI

/// The filter on the hairline under the sidebar's pages (docs/design/sidebar-filter): it takes no height. A small icon
/// at the right of the line opens what the lists show; once you change that, the icon says so in a few words, so a
/// hidden section never looks lost. Filter by Name (⌥⌘F) opens the line into a field in the same space: nothing under
/// it moves.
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
        Menu { menuItems } label: {
            HStack(spacing: 4) {
                Image(systemName: "line.3.horizontal.decrease").font(.system(size: 10, weight: .semibold))
                if !filter.isStandard { Text(filter.summary).font(.system(size: 11)).lineLimit(1) }
            }
            .foregroundStyle(Color.dsFg2)
            .padding(.horizontal, 6)
            .frame(height: Self.iconHeight)
            // The sidebar's own grey cuts the line where it sits; a changed filter is a shade darker.
            .background(filter.isStandard ? Color.dsSide : Color.dsChip, in: Capsule())
            .contentShape(Capsule())
        }
        .menuStyle(.button)
        .menuIndicator(.hidden)
        .buttonStyle(.plain)
        .fixedSize()
        .help(filter.isStandard ? "Filters (⌥⌘F filters by name)" : "Filters: \(filter.changes.joined(separator: ", "))")
        .accessibilityLabel("Sidebar filters")
        .accessibilityValue(filter.isStandard ? "As usual" : filter.changes.joined(separator: ", "))
    }

    @ViewBuilder private var menuItems: some View {
        Button { start() } label: { Text("Filter by Name"); Text("⌥⌘F") }
        Divider()
        Section("Show") {
            if areas.showsAgents { Toggle("Agents", isOn: $filter.showsAgents) }
            if areas.showsProjects { Toggle("Projects", isOn: $filter.showsProjects) }
            if areas.showsChats { Toggle("Conversations", isOn: $filter.showsChats) }
        }
        Section("Lists") {
            Toggle(isOn: $filter.showsEarlier) { Text("Earlier Conversations"); Text("Those quiet for 3 days, in their project") }
            Toggle(isOn: $filter.fullLists) { Text("Every Row"); Text("Not a few of each and “N more”") }
            Toggle(isOn: $filter.foldsSides) { Text("Fold Side Conversations"); Text("Under the one they came from") }
        }
        Divider()
        Button("Show Everything") { filter = .everything }.disabled(filter == .everything)
        if !filter.isStandard { Button("Back to the Usual Sidebar") { filter = .standard } }
    }

    // MARK: The field

    private var field: some View {
        HStack(spacing: 6) {
            Image(systemName: "line.3.horizontal.decrease").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.dsFg2)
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
        .padding(.leading, 9).padding(.trailing, 5)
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
