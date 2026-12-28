import PiopioKit
import PiopioTranscript
import SwiftUI

/// Under a factory's bar, on every tab (docs/spec/56 SF16): the line stopped because three jobs in a row failed alike,
/// which waits for you, or it's on hold and goes on by itself.
struct FactoryHoldStrip: View {
    let engine: EngineController
    let factory: Factory
    @Binding var item: SidebarItem
    /// Opens Setup on a part of it.
    let setUp: (String) -> Void
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        if factory.state == .stopped, let f = factory.failures {
            strip("exclamationmark.triangle", FactoryHolds.words(f)) {
                if let last = f.jobs.last { Button("Open Last Job") { item = .factoryJob(last.id) }.buttonStyle(PillStyle(kind: .outline)) }
                Button("Resume") { act { try await engine.resumeFactory(factory.id) } }.buttonStyle(PillStyle(kind: .primary))
            }
        } else if let hold = factory.hold {
            strip("pause", FactoryHolds.words(hold)) {
                switch hold.what {
                case .main:
                    if let url = hold.url.flatMap(FactoryWords.link) { Button("Open on GitHub") { NSWorkspace.shared.open(url) }.buttonStyle(PillStyle(kind: .outline)) }
                    Button("Start Anyway") { act { try await engine.startFactoryAnyway(factory.id) } }.buttonStyle(PillStyle(kind: .outline))
                        .help("Jobs start, and can be merged, until \(hold.branch ?? "main") passes again: for the job that fixes it, for instance")
                case .budget: Button("Change Limit…") { setUp("limits") }.buttonStyle(PillStyle(kind: .outline))
                case .plan: Button("Use Another Model…") { setUp("line") }.buttonStyle(PillStyle(kind: .outline))
                }
            }
        }
    }

    private func strip<Actions: View>(_ symbol: String, _ words: FactoryHolds.Words, @ViewBuilder actions: @escaping () -> Actions) -> some View {
        FactoryStrip(symbol: symbol, title: words.title, note: words.note, busy: busy, error: error, actions: actions)
    }

    private func act(_ work: @escaping () async throws -> Void) {
        busy = true
        Task {
            do { try await work(); error = nil } catch { self.error = error.localizedDescription }
            busy = false
        }
    }
}

/// Another job changes files this one changes too (SF23). It only says so.
struct SameFilesRow: View {
    let same: FactoryJob.SameFile
    var quiet = Color.dsFg2
    let open: () -> Void

    var body: some View {
        let words = FactoryHolds.words(same)
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "arrow.triangle.pull").font(.system(size: 11)).foregroundStyle(quiet).frame(width: 14).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(words.title).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg)
                Text.withCode(words.note, size: 12).foregroundStyle(quiet).lineSpacing(2)
            }
            .fixedSize(horizontal: false, vertical: true).help(same.files.joined(separator: "\n"))
            Spacer(minLength: 12)
            Button(FactoryHolds.open(same), action: open).buttonStyle(.link).font(.system(size: 12)).fixedSize()
        }
    }
}

extension FactoryWords {
    static func cantMerge(_ m: FactoryMainFailing) -> String { "\(m.branch) is failing on GitHub" }
    static let mergeWhen = "You can merge this when it passes, or after Start Anyway on the factory's page."
}

/// A strip that says something waits or stopped, and what you can do about it.
struct FactoryStrip<Actions: View>: View {
    let symbol: String
    let title: String
    let note: String
    var busy = false
    var error: String?
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                Image(systemName: symbol).font(.system(size: 14)).foregroundStyle(Color.dsWaitingText).frame(width: 18).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text(title).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg)
                    Text.withCode(note, size: 12).foregroundStyle(Color.dsWaitingText).textSelection(.enabled)
                }
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 8)
                HStack(spacing: 8) { actions() }.disabled(busy).fixedSize()
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).padding(.leading, 30).fixedSize(horizontal: false, vertical: true) }
        }
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(Color.dsWaitingTint, in: RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous))
    }
}
