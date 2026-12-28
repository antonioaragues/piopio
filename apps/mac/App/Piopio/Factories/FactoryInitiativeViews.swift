import PiopioKit
import PiopioTranscript
import SwiftUI

/// An initiative's jobs (docs/spec/56 SF50): in its plan, when each starts; approved, where each is and a way to it.
struct FactoryPartRows: View {
    let parts: [FactoryPart]
    let approved: Bool
    let open: (String) -> Void

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(parts.enumerated()), id: \.element.n) { i, p in
                if i > 0 { Divider() }
                row(p)
            }
        }
    }

    @ViewBuilder private func row(_ p: FactoryPart) -> some View {
        let state = approved ? FactoryInitiatives.state(p, in: parts) : FactoryInitiatives.order(p)
        let line = HStack(alignment: .firstTextBaseline, spacing: 10) {
            if approved { mark(p).frame(width: 14) }
            Text("\(p.n)").foregroundStyle(Color.dsFg2).monospacedDigit().frame(width: 14, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                Text(Inline.attributed(p.title)).foregroundStyle(p.state == .dropped ? Color.dsFg3 : Color.dsFg).strikethrough(p.state == .dropped).multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                if !approved {
                    ForEach([p.text, FactoryInitiatives.tests(p)].compactMap { $0 }, id: \.self) { Text(Inline.attributed($0)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
                }
            }
            Spacer(minLength: 12)
            if FactoryInitiatives.asks(p), let job = p.job {
                Text(state).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize()
                Button("Review") { open(job) }.buttonStyle(PillStyle(kind: .toolbar, compact: true)).accessibilityLabel("Review \(p.title)")
            } else {
                Text(state).font(.system(size: 12)).foregroundStyle(p.state == .ended ? Color.dsWarn : Color.dsFg2).fixedSize()
                if p.job != nil { Image(systemName: "chevron.right").font(.system(size: 9.5, weight: .semibold)).foregroundStyle(Color.dsFg3).accessibilityHidden(true) }
            }
        }
        .font(.system(size: 13))
        .padding(.vertical, 8)
        .contentShape(Rectangle())
        if let job = p.job, !FactoryInitiatives.asks(p) { Button { open(job) } label: { line }.buttonStyle(.plain) } else { line }
    }

    @ViewBuilder private func mark(_ p: FactoryPart) -> some View {
        switch p.state {
        case .merged: Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.dsGreen).accessibilityHidden(true)
        case .ended: Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.dsWarn).accessibilityHidden(true)
        case .dropped: Image(systemName: "minus").font(.system(size: 10, weight: .bold)).foregroundStyle(Color.dsFg3).accessibilityHidden(true)
        case .underWay: StatusDot(status: FactoryInitiatives.asks(p) ? .waiting : p.status == .working ? .running : .idle)
        case .waiting, .ready, .queued: Circle().strokeBorder(Color.dsLine, lineWidth: 1).frame(width: 8, height: 8).accessibilityHidden(true)
        }
    }
}

/// On the Line: one row, with its jobs under it and what each waits for.
struct FactoryInitiativeCard: View {
    let job: FactoryJob
    let initiative: FactoryJob.Initiative
    let open: (String) -> Void
    @State private var closed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                Button { withAnimation(.snappy(duration: 0.18)) { closed.toggle() } } label: {
                    Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color.dsFg3).rotationEffect(.degrees(closed ? 0 : 90)).frame(width: 14, height: 20).contentShape(Rectangle())
                }
                .buttonStyle(.plain).accessibilityLabel(closed ? "Show its jobs" : "Hide its jobs")
                Button { open(job.id) } label: {
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(FactoryWords.named(job)).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg).lineLimit(1)
                            Text("Initiative · \(FactoryInitiatives.progress(initiative.parts)) · \(FactoryWords.usd(initiative.usd))").font(.system(size: 12)).foregroundStyle(Color.dsFg2).monospacedDigit()
                        }
                        Spacer()
                        if job.status == .working { Text("checking the whole").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                        Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(Color.dsFg3).accessibilityHidden(true)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            if !closed { FactoryPartRows(parts: initiative.parts, approved: true, open: open).padding(.leading, 24) }
        }
        .padding(.horizontal, 18).padding(.vertical, 12)
        .settingsRows()
    }
}
