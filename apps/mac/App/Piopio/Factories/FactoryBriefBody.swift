import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

/// The brief drawn for a human decision: plain summary + clean checklist first; test commands, tags, Won't do and
/// expected files folded under "Technical details".
struct FactoryBriefBody: View {
    let brief: FactoryBrief
    @State private var showDetails = false

    private var hasDetails: Bool {
        brief.requirements.contains { $0.command != nil || $0.critical || $0.keepsWorking || $0.reproduces }
            || !brief.wontDoItems.isEmpty
            || !brief.touches.isEmpty
    }

    private var detailsSummary: String {
        let checks = brief.requirements.count { $0.command != nil }
        let parts = [
            checks > 0 ? "\(checks) \(checks == 1 ? "check" : "checks")" : nil,
            !brief.wontDoItems.isEmpty ? "won't do" : nil,
            !brief.touches.isEmpty ? "\(brief.touches.count) \(brief.touches.count == 1 ? "file" : "files")" : nil,
        ].compactMap { $0 }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !brief.clarify.isEmpty {
                Text(Inline.attributed("Needs clarifying: \(brief.clarify)")).font(.system(size: 13)).foregroundStyle(Color.dsFg)
            }
            if !brief.changes.isEmpty {
                Text(Inline.attributed(brief.changes))
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg).lineSpacing(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if !brief.requirements.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Done when").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                    ForEach(brief.requirements) { r in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text("\(r.n).").foregroundStyle(Color.dsFg3).monospacedDigit()
                            VStack(alignment: .leading, spacing: 2) {
                                Text(Inline.attributed(r.text))
                                    .foregroundStyle(Color.dsFg)
                                    .fixedSize(horizontal: false, vertical: true)
                                if r.command == nil {
                                    Text("Nothing checks it: look yourself")
                                        .font(.system(size: 11.5)).foregroundStyle(r.critical ? Color.dsWarn : Color.dsFg2)
                                }
                            }
                        }
                        .font(.system(size: 13))
                    }
                }
            }
            if hasDetails {
                VStack(alignment: .leading, spacing: 8) {
                    Button { withAnimation(.snappy(duration: 0.18)) { showDetails.toggle() } } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "chevron.right")
                                .font(.system(size: 9.5, weight: .semibold)).foregroundStyle(Color.dsFg3)
                                .rotationEffect(.degrees(showDetails ? 90 : 0))
                            Text("Technical details").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                            if !showDetails, !detailsSummary.isEmpty {
                                Text("· \(detailsSummary)").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                            }
                            Spacer()
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if showDetails {
                        VStack(alignment: .leading, spacing: 12) {
                            if !brief.requirements.isEmpty {
                                VStack(alignment: .leading, spacing: 8) {
                                    Text("How each item is checked").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                                    ForEach(brief.requirements) { r in
                                        VStack(alignment: .leading, spacing: 2) {
                                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                                Text("\(r.n).").font(.system(size: 12)).foregroundStyle(Color.dsFg3).monospacedDigit()
                                                if let command = r.command {
                                                    Text(verbatim: command).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color.dsFg).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                                                } else {
                                                    Text("No automated command").font(.system(size: 12)).foregroundStyle(Color.dsWarn)
                                                }
                                            }
                                            let note = marks(r)
                                            if !note.isEmpty {
                                                Text(note).font(.system(size: 11.5)).foregroundStyle(Color.dsFg3).padding(.leading, 18)
                                            }
                                        }
                                    }
                                }
                            }
                            if !brief.wontDoItems.isEmpty {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text("Won't do").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                                    ForEach(Array(brief.wontDoItems.enumerated()), id: \.offset) { _, line in
                                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                                            Text("•").foregroundStyle(Color.dsFg3).accessibilityHidden(true)
                                            Text(Inline.attributed(line)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                                        }
                                    }
                                }
                            }
                            if !brief.touches.isEmpty {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text("Expected files").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                                    ForEach(Array(brief.touches.enumerated()), id: \.offset) { _, path in
                                        Text(Inline.attributed(path)).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                                    }
                                }
                            }
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }
                }
                .padding(.top, 2)
            }
        }
    }

    private func marks(_ r: FactoryBrief.Requirement) -> String {
        [r.critical ? "critical" : nil, r.reproduces ? "shown by a test before the fix" : nil, r.keepsWorking ? "keeps working" : nil].compactMap { $0 }.joined(separator: " · ")
    }
}
