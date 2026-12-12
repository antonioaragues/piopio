import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

/// About Piopio (docs/design/updates ⑤), in place of the stock panel: the app on the left (icon, version, whether
/// it's up to date, links), every version on the right, newest first. Settings › General's What's New and ⌘K's
/// "What's New" open it too.
struct AboutView: View {
    static let windowID = "about"

    var body: some View {
        HStack(spacing: 0) {
            AboutSide()
                .frame(width: 240)
                .frame(maxHeight: .infinity, alignment: .top)
            VersionHistory()
        }
        .frame(width: 780, height: 540)
        // The two sides' colours reach under the hidden title bar.
        .background {
            HStack(spacing: 0) {
                Color.dsSide.frame(width: 240).overlay(alignment: .trailing) { Rectangle().fill(Color.dsLine).frame(width: 0.5) }
                Color.dsWin
            }
            .ignoresSafeArea()
        }
    }
}

/// Opens About Piopio from anywhere (the app menu, Settings, ⌘K).
struct AboutButton: View {
    @Environment(\.openWindow) private var openWindow
    var title = "About Piopio"

    var body: some View {
        Button(title) { openWindow(id: AboutView.windowID) }
    }
}

private struct AboutSide: View {
    private var updater: AppUpdater { AppUpdater.shared }

    var body: some View {
        VStack(spacing: 0) {
            Image(nsImage: NSApp.applicationIconImage)
                .resizable().interpolation(.high)
                .frame(width: 92, height: 92)
                .padding(.bottom, 8)
            Text("Piopio").font(.system(size: 20, weight: .bold)).foregroundStyle(Color.dsFg)
            Text("Version \(updater.version)").font(.system(size: 12)).foregroundStyle(Color.dsFg3).textSelection(.enabled)
                .padding(.top, 2).padding(.bottom, 16)
            UpdateStatus()
            VStack(alignment: .leading, spacing: 0) {
                link("Source on GitHub", "https://github.com/antonioaragues/piopio")
                link("Report a problem", "https://github.com/antonioaragues/piopio/issues/new")
                link("License (MIT)", "https://github.com/antonioaragues/piopio/blob/main/LICENSE", last: true)
            }
            .padding(.top, 18)
            Spacer(minLength: 12)
            if updater.isConfigured {
                (Text(updater.installsAutomatically ? "Updates install by themselves when you quit. " : "Updates wait for you to install them. ")
                 + Text("Change").foregroundStyle(Color.accentColor))
                    .font(.system(size: 11.5)).foregroundStyle(Color.dsFg3)
                    .multilineTextAlignment(.center)
                    .onTapGesture { openSettings(.general) }
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 22)
        .padding(.bottom, 18)
    }

    private func link(_ title: String, _ url: String, last: Bool = false) -> some View {
        Button { if let u = URL(string: url), ContentLink.allows(u) { NSWorkspace.shared.open(u) } } label: {
            HStack {
                Text(title).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                Spacer()
                Image(systemName: "arrow.up.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3)
            }
            .padding(.vertical, 6).padding(.horizontal, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .bottom) { if !last { Rectangle().fill(Color.dsLine).frame(height: 0.5) } }
    }
}

/// Whether Piopio is up to date, live: up to date (Check now), checking, an update ready (Restart to Update),
/// couldn't check (Try again), or a build that doesn't update itself.
private struct UpdateStatus: View {
    private var updater: AppUpdater { AppUpdater.shared }

    var body: some View {
        Group {
            if !updater.isConfigured {
                row(Image(systemName: "info.circle"), Color.dsFg3, "Updates are off", "Development builds don't update themselves.")
            } else if let pending = updater.pending {
                VStack(alignment: .leading, spacing: 9) {
                    let ready: Bool = { if case .ready = pending { return true }; return false }()
                    row(Image(systemName: "arrow.down.circle"), DataColor.series(3), "\(pending.info.version) is \(ready ? "ready" : "available")",
                        ready ? "Downloaded" : "Not downloaded yet", action: ("What's in it", openUpdate))
                    Button(ready ? "Restart to Update" : "Download and Restart") { updater.restart() }
                        .buttonStyle(PillStyle(kind: .primary, compact: true))
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                switch updater.check {
                case .checking:
                    HStack(alignment: .top, spacing: 8) {
                        ProgressView().controlSize(.mini).frame(width: 14)
                        words("Checking for updates…", "Usually a second or two")
                    }
                case .failed(let message):
                    row(Image(systemName: "exclamationmark.circle"), Color.dsFg2, "Couldn't check", message, action: ("Try again", updater.checkInBackground))
                case .idle:
                    row(Image(systemName: "checkmark.circle"), Color.dsGreen, "Up to date", checked, action: ("Check now", updater.checkInBackground))
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 11).padding(.vertical, 9)
        .background(updater.pending != nil ? DataColor.yolkSoft : Color.dsWin, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Color.dsLine, lineWidth: 0.5))
    }

    private var checked: String {
        guard let date = updater.lastCheck else { return "Not checked yet" }
        let time = date.formatted(date: .omitted, time: .shortened)
        if Calendar.current.isDateInToday(date) { return "Checked today at \(time)" }
        if Calendar.current.isDateInYesterday(date) { return "Checked yesterday at \(time)" }
        return "Checked \(date.formatted(date: .abbreviated, time: .omitted))"
    }

    private func openUpdate() {
        WindowOpener.shared.showMain()
        NotificationCenter.default.post(name: .selectItem, object: SidebarItem.update.raw)
    }

    private func row(_ icon: Image, _ tint: Color, _ title: String, _ detail: String, action: (String, () -> Void)? = nil) -> some View {
        HStack(alignment: .top, spacing: 8) {
            icon.font(.system(size: 13)).foregroundStyle(tint).frame(width: 14).padding(.top, 1)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Color.dsFg)
                HStack(spacing: 0) {
                    Text(detail).foregroundStyle(Color.dsFg3)
                    if let action {
                        Text(" · ").foregroundStyle(Color.dsFg3)
                        Button(action.0, action: action.1).buttonStyle(.plain).foregroundStyle(Color.accentColor)
                            .disabled(!updater.canCheck && action.0 != "What's in it")
                    }
                }
                .font(.system(size: 11.5))
                .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func words(_ title: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Color.dsFg)
            Text(detail).font(.system(size: 11.5)).foregroundStyle(Color.dsFg3)
        }
    }
}

/// Every version in this build's CHANGELOG.md, newest first, on a timeline; a downloaded update on top.
private struct VersionHistory: View {
    private var whatsNew: WhatsNew { WhatsNew.shared }
    private var updater: AppUpdater { AppUpdater.shared }

    var body: some View {
        let releases = whatsNew.changelog.releases
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("What's new").font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.dsFg)
                Text("\(releases.count) \(releases.count == 1 ? "version" : "versions")").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            }
            .padding(.horizontal, 24).padding(.top, 2).padding(.bottom, 8)
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if let pending = updater.pending {
                        VersionEntry(version: pending.info.version, date: nil, content: pending.info.notes, tag: .update, last: releases.isEmpty)
                    }
                    ForEach(Array(releases.enumerated()), id: \.element.id) { i, release in
                        VersionEntry(version: release.version, date: release.date.map(WhatsNew.date), content: release.content,
                                     tag: release.version == whatsNew.current ? .current : i == releases.count - 1 ? .first : nil,
                                     last: i == releases.count - 1)
                    }
                    if releases.isEmpty {
                        Text("This build has no release notes.").font(.system(size: 13)).foregroundStyle(Color.dsFg3).padding(.top, 20)
                    }
                }
                .padding(.leading, 24).padding(.trailing, 24).padding(.bottom, 20)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

}

private struct VersionEntry: View {
    enum Tag { case current, first, update }

    let version: String
    let date: String?
    let content: Changelog.Content
    let tag: Tag?
    let last: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            // The timeline: a dot, then the line down to the next version.
            VStack(spacing: 0) {
                Circle()
                    .fill(tag == .current || tag == .update ? DataColor.yolk : Color.dsWin)
                    .overlay(Circle().stroke(tag == .current || tag == .update ? DataColor.yolk : Color.dsFg3, lineWidth: 1.5))
                    .frame(width: 9, height: 9)
                    .padding(.top, 5)
                if !last { Rectangle().fill(Color.dsLine).frame(width: 1).frame(maxHeight: .infinity).padding(.top, 4) }
            }
            .frame(width: 10)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    Text(version).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Color.dsFg)
                    if let date { Text(date).font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
                    if let tag { label(tag) }
                }
                .padding(.bottom, 3)
                Text(content.headline ?? "Piopio \(version)").font(.system(size: 15, weight: .semibold)).foregroundStyle(Color.dsFg)
                    .fixedSize(horizontal: false, vertical: true)
                if let lead = content.lead {
                    Text(inline(lead)).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true).padding(.top, 2)
                }
                if content.isRich {
                    HStack(alignment: .top, spacing: 8) {
                        ForEach(Array(content.highlights.prefix(3).enumerated()), id: \.offset) { i, h in
                            VStack(alignment: .leading, spacing: 4) {
                                HighlightArt(highlight: h, tone: i, symbolSize: 22)
                                    .frame(height: 62)
                                    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).stroke(Color.dsLine, lineWidth: 0.5))
                                Text(h.title).font(.system(size: 11.5)).foregroundStyle(Color.dsFg2).lineLimit(1)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        ForEach(0..<max(0, 3 - content.highlights.count), id: \.self) { _ in Color.clear.frame(maxWidth: .infinity, maxHeight: 1) }
                    }
                    .padding(.top, 10)
                } else {
                    VStack(alignment: .leading, spacing: 3) {
                        ForEach(Array(content.highlights.enumerated()), id: \.offset) { _, h in bullet(h.title.isEmpty ? h.text : "**\(h.title)** · \(h.text)") }
                        ForEach(content.sections.flatMap(\.items), id: \.self) { bullet($0) }
                    }
                    .padding(.top, 6)
                }
                HStack(spacing: 10) {
                    Button(action: open) {
                        HStack(spacing: 5) { Text("Open the page"); Image(systemName: "arrow.right").font(.system(size: 10, weight: .semibold)) }
                    }
                    .buttonStyle(PillStyle(kind: .toolbar, compact: true))
                    .background(Color.dsChip, in: RoundedRectangle(cornerRadius: DS.Radius.selector, style: .continuous))
                    if content.isRich, content.smallerCount > 0 {
                        Text("and \(content.smallerCount) smaller \(content.smallerCount == 1 ? "change" : "changes")").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                    }
                }
                .padding(.top, 10)
            }
            .padding(.bottom, 22)
        }
    }

    private func label(_ tag: Tag) -> some View {
        let (text, fill): (String, Color) = switch tag {
        case .current: ("You're on this", DataColor.yolkSoft)
        case .first: ("First release", Color.dsChip)
        case .update: ("Ready to install", DataColor.yolkSoft)
        }
        return Text(text).font(.system(size: 11)).foregroundStyle(Color.dsFg)
            .padding(.horizontal, 6).padding(.vertical, 1)
            .background(fill, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
    }

    private func bullet(_ markdown: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("•").foregroundStyle(Color.dsFg3)
            Text(inline(markdown)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
        .font(.system(size: 12.5))
    }

    private func open() {
        WindowOpener.shared.showMain()
        NotificationCenter.default.post(name: .selectItem, object: (tag == .update ? SidebarItem.update : .whatsNew(version)).raw)
    }
}
