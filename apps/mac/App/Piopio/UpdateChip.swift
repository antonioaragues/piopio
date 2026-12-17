import PiopioKit
import PiopioTranscript
import SwiftUI

/// The Update chip (docs/design/updates ①): yolk, in the sidebar's top bar, only while an update waits. A click opens
/// its preview: the highlights' drawings, what's in it, Restart to Update and See Every Change.
struct UpdateChip: View {
    private var updater: AppUpdater { AppUpdater.shared }
    @AppStorage("sidebarItem") private var itemRaw = "home"
    @State private var showing = false
    @State private var hovering = false

    var body: some View {
        if let pending = updater.pending {
            Button { showing.toggle() } label: {
                // Beside Back/Forward a narrow sidebar has no room for the word: the icon alone, in the same yolk capsule.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 5) {
                        icon
                        Text("Update").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg)
                    }
                    .padding(.leading, 7).padding(.trailing, 9)
                    icon.padding(.horizontal, 6)
                }
                .frame(height: 24)
                .background(DataColor.yolkSoft.opacity(hovering ? 0.75 : 1), in: Capsule())
                .overlay(Capsule().stroke(DataColor.yolk, lineWidth: showing || itemRaw == SidebarItem.update.raw ? 1.5 : 0))
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .onHover { hovering = $0 }
            .help("Piopio \(pending.info.version) is ready")
            .accessibilityLabel("Update to Piopio \(pending.info.version)")
            .popover(isPresented: $showing, arrowEdge: .bottom) {
                UpdatePreview(pending: pending) { showing = false }
            }
            .onReceive(NotificationCenter.default.publisher(for: .showUpdatePreview)) { _ in showing = true }
        }
    }

    private var icon: some View {
        Image(systemName: "arrow.down.circle").font(.system(size: 12, weight: .medium)).foregroundStyle(DataColor.series(3))
    }
}

/// The chip's popover (docs/design/updates ①): the drawings, the version, the headline and highlights, then the two
/// actions. While Restart waits for something running here, it says what, with Restart Now Anyway.
struct UpdatePreview: View {
    let pending: AppUpdater.Pending
    let close: () -> Void
    private var updater: AppUpdater { AppUpdater.shared }

    var body: some View {
        Group {
            if !updater.waitingFor.isEmpty { waiting } else { preview }
        }
        .frame(width: 340)
        .background(Color.dsWin)
    }

    private var info: UpdateInfo { pending.info }
    private var isReady: Bool { if case .ready = pending { return true }; return false }

    private var preview: some View {
        VStack(alignment: .leading, spacing: 0) {
            let highlights = Array(info.notes.highlights.prefix(3))
            if info.notes.isRich {
                HStack(spacing: 0) {
                    ForEach(Array(highlights.enumerated()), id: \.offset) { i, h in
                        HighlightArt(highlight: h, tone: i, symbolSize: 28).frame(maxWidth: .infinity)
                    }
                }
                .frame(height: 96)
                .overlay(alignment: .bottom) { Rectangle().fill(Color.dsLine).frame(height: 0.5) }
            }
            VStack(alignment: .leading, spacing: 0) {
                Text(meta).font(.system(size: 11.5)).foregroundStyle(Color.dsFg3).padding(.bottom, 3)
                Text(info.notes.headline ?? "Piopio \(info.version)")
                    .font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.dsFg)
                    .fixedSize(horizontal: false, vertical: true)
                if !highlights.isEmpty {
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(Array(highlights.enumerated()), id: \.offset) { _, h in
                            HStack(spacing: 8) {
                                Image(systemName: h.symbol ?? HighlightRow.symbol(for: h.title)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).frame(width: 16)
                                Text(h.title.isEmpty ? h.text : h.title).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).lineLimit(1)
                            }
                        }
                        if info.notes.smallerCount > 0 {
                            Text("and \(info.notes.smallerCount) smaller \(info.notes.smallerCount == 1 ? "change" : "changes")")
                                .font(.system(size: 12.5)).foregroundStyle(Color.dsFg3).padding(.leading, 24)
                        }
                    }
                    .padding(.top, 9)
                }
                HStack(spacing: 8) {
                    Button(isReady ? "Restart to Update" : "Download and Restart") {
                        if isReady { updater.restart() } else { close(); updater.restart() }
                    }
                    .buttonStyle(PillStyle(kind: .primary, compact: true))
                    Button("See Every Change") {
                        close()
                        WindowOpener.shared.showMain()
                        NotificationCenter.default.post(name: .selectItem, object: SidebarItem.update.raw)
                    }
                    .buttonStyle(PillStyle(compact: true))
                }
                .padding(.top, 14)
                if isReady {
                    Rectangle().fill(Color.dsLine).frame(height: 0.5).padding(.top, 12).padding(.bottom, 8)
                    Text("Installs anyway when you quit Piopio.").font(.system(size: 11.5)).foregroundStyle(Color.dsFg2)
                }
            }
            .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 14)
        }
    }

    private var meta: String {
        let size = info.bytes.map { " · " + ByteCountFormatter.string(fromByteCount: Int64($0), countStyle: .file) } ?? ""
        return "Piopio \(info.version) · " + (isReady ? "downloaded" : "not downloaded yet\(size)") + " · you have \(updater.shortVersion)"
    }

    private var waiting: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Piopio \(info.version) · downloaded").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3).padding(.bottom, 3)
            Text(waitingTitle).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true)
            Text("Piopio restarts as soon as it's done. Everything else is saved and comes back as it was.")
                .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true).padding(.top, 4)
            HStack(spacing: 8) {
                Button("Restart Now Anyway") { updater.restartAnyway() }.buttonStyle(PillStyle(kind: .primary, compact: true))
                Button("Cancel") { updater.cancelRestart() }.buttonStyle(PillStyle(compact: true))
            }
            .padding(.top, 14)
        }
        .padding(16)
    }

    private var waitingTitle: String {
        let names = updater.waitingFor
        return names.count == 1 ? "Restarting when “\(names[0])” finishes" : "Restarting when \(names.count) sessions finish"
    }
}

extension Notification.Name {
    /// Opens the Update chip's preview (captures).
    static let showUpdatePreview = Notification.Name("piopio.showUpdatePreview")
}
