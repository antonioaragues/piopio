import PiopioKit
import SwiftUI

/// What's new (CHANGELOG.md, bundled): a window that opens by itself on the first launch after an update, with what
/// changed since the version you ran last, and from Help › What's New in Piopio with every version.
@Observable @MainActor
final class WhatsNew {
    static let shared = WhatsNew()
    static let windowID = "whats-new"

    let changelog: Changelog
    /// The version you ran before this one, when the window opened after an update; nil shows every version.
    var updatedFrom: String?

    var current: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?" }

    /// After an update: what came since the last version run. Otherwise, or with nothing written for it, every version.
    var shown: [Changelog.Release] {
        guard let updatedFrom else { return changelog.releases }
        let new = changelog.since(updatedFrom, upTo: current)
        return new.isEmpty ? changelog.releases : new
    }

    var markdown: String {
        shown.map { "## \($0.version)\($0.date.map { " · \($0)" } ?? "")\n\n\($0.notes)" }.joined(separator: "\n\n")
    }

    private init() {
        let url = Bundle.main.url(forResource: "CHANGELOG", withExtension: "md")
        changelog = Changelog(markdown: url.flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? "")
    }

    /// At launch: remembers this version, and says whether the window should open because it's newer than the last one
    /// run and has notes. A first launch shows nothing (onboarding is enough), and neither does a downgrade.
    func checkAfterLaunch() -> Bool {
        let key = "lastRunVersion"
        let last = UserDefaults.standard.string(forKey: key)
        UserDefaults.standard.set(current, forKey: key)
        guard let last, Changelog.compare(current, last) == .orderedDescending, !changelog.since(last, upTo: current).isEmpty else { return false }
        updatedFrom = last
        return true
    }
}

struct WhatsNewView: View {
    @State private var whatsNew = WhatsNew.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                Text(whatsNew.updatedFrom == nil ? "What's new in Piopio" : "Piopio was updated")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(Color.dsFg)
                Text(subtitle)
                    .font(.system(size: 13))
                    .foregroundStyle(Color.dsFg2)
            }
            // In line with the notes below (MarkdownDocument's 24pt inset and the text view's 5pt line padding).
            .padding(.horizontal, 29)
            .padding(.top, 28)
            .padding(.bottom, 8)

            if whatsNew.changelog.releases.isEmpty {
                Text("This build has no release notes.")
                    .font(.system(size: 13))
                    .foregroundStyle(Color.dsFg3)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                MarkdownDocument(source: .text(whatsNew.markdown))
            }

            if whatsNew.updatedFrom != nil {
                HStack {
                    Spacer()
                    Button("Show Every Version") { whatsNew.updatedFrom = nil }
                        .buttonStyle(PillStyle(compact: true))
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
            }
        }
        .frame(minWidth: 480, minHeight: 360)
        .background(Color.dsWin)
    }

    private var subtitle: String {
        if let from = whatsNew.updatedFrom { return "Updated from \(from) to \(whatsNew.current). Here's what changed." }
        return "You're on version \(whatsNew.current)."
    }
}

/// "What's New in Piopio" in the Help menu, and Settings › General's link: every version.
struct WhatsNewButton: View {
    @Environment(\.openWindow) private var openWindow
    var title = "What's New in Piopio"

    var body: some View {
        Button(title) {
            WhatsNew.shared.updatedFrom = nil
            openWindow(id: WhatsNew.windowID)
        }
    }
}

/// Opens What's New on the first launch after an update, from the main window (the App itself has no openWindow).
struct WhatsNewAtLaunch: ViewModifier {
    @Environment(\.openWindow) private var openWindow

    func body(content: Content) -> some View {
        content.task {
            if WhatsNew.shared.checkAfterLaunch() { openWindow(id: WhatsNew.windowID) }
        }
    }
}
