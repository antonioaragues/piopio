import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

/// What's new (docs/design/updates): CHANGELOG.md, bundled, read as `Changelog.Content`. After an update the window
/// opens once on the version's page (when it has highlights), and a "What's new in 0.2" row stays in the sidebar until
/// you're done with it (✕ or Done) or for 3 days. About Piopio lists every version.
@Observable @MainActor
final class WhatsNew {
    static let shared = WhatsNew()

    let changelog: Changelog
    let current: String
    /// The version whose row is in the sidebar.
    private(set) var rowVersion: String?
    /// The version you ran before the update that added the row: the page also shows what came in between.
    private(set) var updatedFrom: String?

    /// How long the row stays after an update. The page already opened by itself, so it's only a reminder.
    static let rowLifetime: TimeInterval = 3 * 86_400
    private static let rowKey = "whatsNewRow", fromKey = "whatsNewFrom", untilKey = "whatsNewUntil", lastRunKey = "lastRunVersion"

    private init() {
        current = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?"
        let url = Bundle.main.url(forResource: "CHANGELOG", withExtension: "md")
        changelog = Changelog(markdown: url.flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? "")
        let defaults = UserDefaults.standard
        if let until = defaults.object(forKey: Self.untilKey) as? Date, until > Date(), let version = defaults.string(forKey: Self.rowKey) {
            rowVersion = version
            updatedFrom = defaults.string(forKey: Self.fromKey)
        } else {
            clearDefaults()
        }
        #if DEBUG || PIOPIO_AUTOMATION
        // PIOPIO_DEMO_WHATS_NEW=<version>: the row, as after an update from PIOPIO_DEMO_WHATS_NEW_FROM.
        if let version = ProcessInfo.processInfo.environment["PIOPIO_DEMO_WHATS_NEW"] {
            rowVersion = version
            updatedFrom = ProcessInfo.processInfo.environment["PIOPIO_DEMO_WHATS_NEW_FROM"]
        }
        #endif
    }

    func release(_ version: String) -> Changelog.Release? {
        changelog.releases.first { $0.version == version }
    }

    /// The versions between the one you ran before and `version`, newest first, without `version` itself.
    func earlier(than version: String) -> [Changelog.Release] {
        guard version == rowVersion, let updatedFrom else { return [] }
        return changelog.since(updatedFrom, upTo: version).filter { $0.version != version }
    }

    /// At launch: remembers this version. After an update it adds the row and says whether the page should open (the
    /// new versions have highlights; a version with only fixes just adds the row). A first launch shows nothing
    /// (onboarding is enough), and neither does a downgrade.
    func checkAfterLaunch() -> Bool {
        let defaults = UserDefaults.standard
        let last = defaults.string(forKey: Self.lastRunKey)
        defaults.set(current, forKey: Self.lastRunKey)
        #if DEBUG || PIOPIO_AUTOMATION
        if let version = ProcessInfo.processInfo.environment["PIOPIO_DEMO_WHATS_NEW"] { return release(version) != nil }
        #endif
        guard let last, Changelog.compare(current, last) == .orderedDescending else { return false }
        let new = changelog.since(last, upTo: current)
        guard !new.isEmpty else { return false }
        rowVersion = current
        updatedFrom = last
        defaults.set(current, forKey: Self.rowKey)
        defaults.set(last, forKey: Self.fromKey)
        defaults.set(Date().addingTimeInterval(Self.rowLifetime), forKey: Self.untilKey)
        return new.contains { $0.content.isRich }
    }

    /// ✕ on the row, Done on the page: the row goes.
    func dismiss() {
        rowVersion = nil
        updatedFrom = nil
        clearDefaults()
    }

    private func clearDefaults() {
        for key in [Self.rowKey, Self.fromKey, Self.untilKey] { UserDefaults.standard.removeObject(forKey: key) }
    }

    /// A CHANGELOG date ("2026-12-11") as people read it ("11 December", with the year when it isn't this one).
    static func date(_ iso: String) -> String {
        let parser = DateFormatter()
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.dateFormat = "yyyy-MM-dd"
        guard let date = parser.date(from: iso) else { return iso }
        let sameYear = Calendar.current.component(.year, from: date) == Calendar.current.component(.year, from: Date())
        return date.formatted(.dateTime.day().month(.wide).year(sameYear ? .omitted : .defaultDigits))
    }

    /// "0.2" for 0.2.0, "0.2.1" otherwise: how the row and the chip name a version.
    static func short(_ version: String) -> String {
        version.hasSuffix(".0") && version.split(separator: ".").count == 3 ? String(version.dropLast(2)) : version
    }

    /// A highlight's picture from the bundle (docs/whats-new/<version>/<name>.png, copied as whats-new/…), with its
    /// -dark twin in dark mode when there is one.
    static func picture(_ path: String, dark: Bool) -> NSImage? {
        guard let resources = Bundle.main.resourceURL else { return nil }
        let relative = path.hasPrefix("docs/") ? String(path.dropFirst(5)) : path
        let url = resources.appending(path: relative)
        if dark {
            let darkURL = url.deletingPathExtension().path + "-dark.png"
            if let image = NSImage(contentsOfFile: darkURL) { return image }
        }
        return NSImage(contentsOf: url)
    }

    /// A highlight's link: piopio:<sidebar item>, piopio:settings:<page> (or :computer-use, inside Tools), or a web
    /// address.
    static func open(_ url: String) {
        if url == "piopio:settings:computer-use" {
            openComputerUseSettings()
        } else if url.hasPrefix("piopio:settings:") {
            let name = url.dropFirst("piopio:settings:".count).lowercased()
            let page = SettingsPage.allCases.first { "\($0)".lowercased() == name || $0.rawValue.lowercased() == name } ?? .general
            openSettings(page)
        } else if url.hasPrefix("piopio:") {
            WindowOpener.shared.showMain()
            NotificationCenter.default.post(name: .selectItem, object: String(url.dropFirst("piopio:".count)))
        } else if let link = URL(string: url), ["https", "http"].contains(link.scheme) {
            NSWorkspace.shared.open(link)
        }
    }
}

// MARK: - The page

/// What's New for one version (docs/design/updates ③): the headline and lead, the first highlight big with its drawing,
/// the others as tiles, then the smaller changes in columns. `preInstall` is the update you haven't installed yet
/// (②): a strip says so, Restart is the page's black button, and the ways to each feature wait for the update.
struct WhatsNewPage: View {
    let version: String
    let content: Changelog.Content
    var date: String?
    var preInstall = false
    var earlier: [Changelog.Release] = []
    var back: () -> Void

    private var updater: AppUpdater { AppUpdater.shared }

    var body: some View {
        VStack(spacing: 0) {
            header
            if preInstall { notice }
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    WhatsNewBody(version: version, content: content, date: date, preInstall: preInstall)
                    ForEach(earlier) { release in
                        WhatsNewEarlier(release: release).padding(.top, 34)
                    }
                    if !preInstall { end.padding(.top, 28) }
                }
                .frame(maxWidth: 760, alignment: .leading)
                .padding(.horizontal, 36)
                .padding(.top, 30)
                .padding(.bottom, 36)
                .frame(maxWidth: .infinity)
            }
        }
        .background(Color.dsWin)
        .onExitCommand(perform: back)
    }

    private var header: some View {
        PageHeader(preInstall ? "What's new" : "What's new in \(WhatsNew.short(version))",
                   subtitle: preInstall ? "Piopio \(version) · not installed yet" : subtitle) {
            if preInstall {
                Button("Close", action: back).buttonStyle(PillStyle(kind: .toolbar, compact: true)).help("Close (Esc)")
                Button("Restart to Update") { updater.restart() }.buttonStyle(PillStyle(kind: .primary, compact: true))
            } else {
                Button("Done") { WhatsNew.shared.dismiss(); back() }
                    .buttonStyle(PillStyle(kind: .primary, compact: true))
                    .help("Done with What's New: it leaves the sidebar")
            }
        }
    }

    private var subtitle: String {
        if let from = WhatsNew.shared.updatedFrom, version == WhatsNew.shared.rowVersion { return "Updated from \(from)" + (date.map { " · \($0)" } ?? "") }
        return date ?? ""
    }

    private var notice: some View {
        HStack(spacing: 8) {
            Image(systemName: "arrow.down.circle").foregroundStyle(DataColor.series(3))
            (Text("\(version) is downloaded").foregroundStyle(Color.dsFg)
             + Text(" · you're on \(updater.shortVersion). Nothing changes until you restart or quit.").foregroundStyle(Color.dsFg2))
                .lineLimit(1)
            Spacer(minLength: 0)
        }
        .font(.system(size: 12.5))
        .padding(.horizontal, 18).padding(.vertical, 8)
        .background(DataColor.yolkSoft)
        .overlay(alignment: .bottom) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
    }

    private var end: some View {
        HStack(spacing: 14) {
            Chick(size: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text("That's everything new in \(WhatsNew.short(version)).").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg)
                Text("This page stays in the sidebar until you're done with it. About Piopio has every version.")
                    .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
            }
            Spacer(minLength: 8)
            Button("Done") { WhatsNew.shared.dismiss(); back() }.buttonStyle(PillStyle(compact: true))
        }
        .padding(.horizontal, 18).padding(.vertical, 14)
        .background(Color(nsColor: DS.bubble), in: RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous))
    }
}

/// The version itself: meta, headline, lead, highlights, smaller changes.
struct WhatsNewBody: View {
    let version: String
    let content: Changelog.Content
    var date: String?
    var preInstall = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Chick(size: 20)
                Text("Version \(version)" + (date.map { " · \($0)" } ?? "")).font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            }
            .padding(.bottom, 10)
            Text(content.headline ?? "Piopio \(version)")
                .font(.system(size: 28, weight: .bold)).tracking(-0.3).foregroundStyle(Color.dsFg)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.bottom, 8)
            if let lead = content.lead {
                Text(inline(lead)).font(.system(size: 14)).foregroundStyle(Color.dsFg2)
                    .frame(maxWidth: 560, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.bottom, 22)
            }
            if content.isRich {
                if let first = content.highlights.first {
                    HighlightHero(highlight: first, preInstall: preInstall)
                }
                let rest = Array(content.highlights.dropFirst().prefix(2))
                if !rest.isEmpty {
                    HStack(alignment: .top, spacing: 14) {
                        ForEach(Array(rest.enumerated()), id: \.offset) { i, h in
                            HighlightTile(highlight: h, tone: i + 1, preInstall: preInstall)
                        }
                    }
                    .padding(.top, 14)
                }
            } else {
                // Notes written before What's New had a shape: the bullets as rows with a glyph.
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(content.highlights.enumerated()), id: \.offset) { _, h in HighlightRow(highlight: h) }
                }
            }
            SmallerChanges(sections: content.sections).padding(.top, 26)
        }
    }
}

/// A version between the one you ran and this one, after it on the page: smaller, its highlights as rows.
private struct WhatsNewEarlier: View {
    let release: Changelog.Release

    var body: some View {
        let content = release.content
        VStack(alignment: .leading, spacing: 0) {
            Text("Also in \(WhatsNew.short(release.version))").font(.system(size: 12)).foregroundStyle(Color.dsFg3).padding(.bottom, 4)
            Text(content.headline ?? "Piopio \(release.version)").font(.system(size: 18, weight: .semibold)).foregroundStyle(Color.dsFg).padding(.bottom, 6)
            ForEach(Array(content.highlights.enumerated()), id: \.offset) { _, h in HighlightRow(highlight: h) }
            SmallerChanges(sections: content.sections).padding(.top, 14)
        }
        .padding(.top, 20)
        .overlay(alignment: .top) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
    }
}

/// Inline Markdown (bold, links, code) in a highlight's sentence.
func inline(_ markdown: String) -> AttributedString {
    Inline.attributed(markdown)
}

/// The first highlight: its drawing beside its words, side by side when there's room.
private struct HighlightHero: View {
    let highlight: Changelog.Highlight
    let preInstall: Bool

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 0) {
                HighlightArt(highlight: highlight, tone: 0, symbolSize: 54).frame(minWidth: 300, maxWidth: .infinity, minHeight: 250)
                words.frame(width: 280)
            }
            VStack(spacing: 0) {
                HighlightArt(highlight: highlight, tone: 0, symbolSize: 54).frame(height: 220)
                words
            }
        }
        .background(Color.dsCard)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Color.dsLine, lineWidth: 0.5))
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("New").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3).padding(.bottom, 6)
            Text(highlight.title).font(.system(size: 17, weight: .semibold)).foregroundStyle(Color.dsFg)
                .fixedSize(horizontal: false, vertical: true).padding(.bottom, 6)
            Text(inline(highlight.text)).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 14)
            HighlightAction(link: highlight.link, preInstall: preInstall)
        }
        .padding(22)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

private struct HighlightTile: View {
    let highlight: Changelog.Highlight
    let tone: Int
    let preInstall: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HighlightArt(highlight: highlight, tone: tone, symbolSize: 40).frame(height: 150)
            VStack(alignment: .leading, spacing: 0) {
                Text(highlight.title).font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dsFg)
                    .fixedSize(horizontal: false, vertical: true).padding(.bottom, 5)
                Text(inline(highlight.text)).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 12)
                HighlightAction(link: highlight.link, preInstall: preInstall)
            }
            .padding(.horizontal, 18).padding(.vertical, 16)
            .frame(maxHeight: .infinity, alignment: .topLeading)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color.dsCard)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Color.dsLine, lineWidth: 0.5))
    }
}

/// A highlight's picture (an app capture, filling its field from the top), or its symbol drawn large on its colour:
/// yolk for the first, then blue and green (Overview's data tints; the text around them stays grey ink).
struct HighlightArt: View {
    let highlight: Changelog.Highlight
    let tone: Int
    var symbolSize: CGFloat = 40
    @Environment(\.colorScheme) private var scheme

    static func field(_ tone: Int) -> Color { tone % 3 == 0 ? DataColor.yolkSoft : DataColor.tint(tone % 3 == 1 ? 0 : 1) }
    static func ink(_ tone: Int) -> Color { tone % 3 == 0 ? DataColor.series(3) : DataColor.series(tone % 3 == 1 ? 0 : 1) }

    var body: some View {
        ZStack {
            Self.field(tone)
            if let path = highlight.picture, let image = WhatsNew.picture(path, dark: scheme == .dark) {
                Image(nsImage: image).resizable().interpolation(.high).aspectRatio(contentMode: .fill)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                    .clipped()
            } else {
                Image(systemName: highlight.symbol ?? "sparkles")
                    .font(.system(size: symbolSize, weight: .light))
                    .foregroundStyle(Self.ink(tone))
            }
        }
        .clipped()
    }
}

/// The way to the feature: a grey pill with an arrow, or "After updating" before the update is installed.
private struct HighlightAction: View {
    let link: Changelog.Link?
    let preInstall: Bool

    var body: some View {
        if let link {
            if preInstall {
                Text("After updating").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3)
            } else {
                Button { WhatsNew.open(link.url) } label: {
                    HStack(spacing: 5) { Text(link.label); Image(systemName: "arrow.right").font(.system(size: 10, weight: .semibold)) }
                }
                .buttonStyle(PillStyle(kind: .toolbar, compact: true))
                .background(Color.dsChip, in: RoundedRectangle(cornerRadius: DS.Radius.selector, style: .continuous))
            }
        }
    }
}

/// A highlight as a row: a glyph in a grey tile, the title and the sentence (older versions, and versions in between).
struct HighlightRow: View {
    let highlight: Changelog.Highlight
    var compact = false

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            Image(systemName: highlight.symbol ?? Self.symbol(for: highlight.title))
                .font(.system(size: compact ? 13 : 15))
                .foregroundStyle(Color.dsFg)
                .frame(width: compact ? 28 : 34, height: compact ? 28 : 34)
                .background(Color(nsColor: DS.bubble), in: RoundedRectangle(cornerRadius: compact ? 7 : 9, style: .continuous))
            VStack(alignment: .leading, spacing: 1) {
                if !highlight.title.isEmpty { Text(highlight.title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(Color.dsFg) }
                Text(inline(highlight.text)).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, compact ? 8 : 12)
        .overlay(alignment: .top) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
    }

    /// For notes written without symbols: the app's own words.
    static func symbol(for title: String) -> String {
        switch title.lowercased() {
        case "build": "hammer"
        case "chat", "conversations": "bubble.left"
        case "agents": "bird"
        case "connectors": "app.connected.to.app.below.fill"
        case "overview": "chart.bar"
        case "updates": "arrow.down.circle"
        case "fixes": "wrench.adjustable"
        default: "sparkles"
        }
    }
}

/// Improvements, Fixes, Also: side by side when there are two, each item with a small mark.
private struct SmallerChanges: View {
    let sections: [Changelog.Section]

    var body: some View {
        if !sections.isEmpty {
            HStack(alignment: .top, spacing: 24) {
                ForEach(sections.prefix(2), id: \.title) { column($0) }
            }
            .padding(.top, 18)
            .overlay(alignment: .top) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
            ForEach(sections.dropFirst(2), id: \.title) { column($0).padding(.top, 18) }
        }
    }

    private func column(_ section: Changelog.Section) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(section.title).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Color.dsFg).padding(.bottom, 6)
            ForEach(Array(section.items.enumerated()), id: \.offset) { i, item in
                HStack(alignment: .firstTextBaseline, spacing: 9) {
                    Image(systemName: section.title.lowercased().hasPrefix("fix") ? "wrench.adjustable" : "plus")
                        .font(.system(size: 10, weight: .medium)).foregroundStyle(Color.dsFg3).frame(width: 12)
                    Text(inline(item)).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                }
                .padding(.vertical, 5)
                .overlay(alignment: .top) { if i > 0 { Rectangle().fill(Color.dsLine).frame(height: 0.5) } }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - The sidebar row

/// "What's new in 0.2" under Home, after an update (docs/design/updates ③④): yolk sparkles, a ✕ on hover, and
/// "Done with What's New" on right-click.
struct WhatsNewRow: View {
    let version: String
    @Binding var item: SidebarItem
    @State private var hovering = false

    var body: some View {
        let selected = item == .whatsNew(version)
        Button { item = .whatsNew(version) } label: {
            HStack(spacing: 10) {
                Image(systemName: "sparkles").font(.system(size: 14)).foregroundStyle(DataColor.series(3)).frame(width: 18)
                Text("What's new in \(WhatsNew.short(version))").font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1)
                Spacer(minLength: 0)
                if hovering {
                    Button(action: done) { Image(systemName: "xmark").font(.system(size: 9, weight: .semibold)) }
                        .buttonStyle(IconButtonStyle(size: 18))
                        .help("Done with What's New")
                        .accessibilityLabel("Done with What's New")
                }
            }
            .rowChrome(selected: selected)
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .contextMenu { Button("Done with What's New", action: done) }
    }

    private func done() {
        if item == .whatsNew(version) { item = .home }
        WhatsNew.shared.dismiss()
    }
}

/// Opens What's New on the first launch after an update, in the main window (docs/design/updates ③).
struct WhatsNewAtLaunch: ViewModifier {
    func body(content: Content) -> some View {
        content.task {
            let whatsNew = WhatsNew.shared
            if whatsNew.checkAfterLaunch(), let version = whatsNew.rowVersion {
                NotificationCenter.default.post(name: .selectItem, object: SidebarItem.whatsNew(version).raw)
            }
        }
    }
}
