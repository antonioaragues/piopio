import PiopioKit
import SwiftUI

/// Meet (docs/spec/54 §3.1): the headline over the chick, what Piopio does in four drawings, and three promises.
/// The drawings are SwiftUI shapes on What's New's fields (yolk, blue, green) and a grey one, so they follow dark mode;
/// each moves once, gently, when the screen appears (not with Reduce Motion). Their content is made up.
struct OnboardingMeet: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = false

    var body: some View {
        VStack(alignment: .leading, spacing: 30) {
            HStack(alignment: .bottom, spacing: 18) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Pío pío. Here's Piopio in a minute.").font(.system(size: 13)).foregroundStyle(Color.dsFg3)
                    Text("AI that works with you,\nat home on your Mac.")
                        .font(.system(size: 40, weight: .bold)).tracking(-1.1).lineSpacing(-2)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                }
                Spacer(minLength: 12)
                Chick(size: 72, ring: 5)
                    .rotationEffect(.degrees(shown ? 0 : -8), anchor: .bottom)
            }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 196), spacing: 18, alignment: .top)], alignment: .leading, spacing: 22) {
                tile("Conversations", "Ask anything, attach anything. Answers can come back as charts, documents or small apps.", field: DataColor.yolkSoft) { ConversationDrawing(shown: shown) }
                tile("Projects", "A folder on your Mac. Piopio, or your own Claude Code or Codex, reads, plans and edits. It asks first.", field: DataColor.tint(0)) { ProjectDrawing(shown: shown) }
                tile("Agents", "Assistants that keep going while you're away, with memory, schedules and your messaging apps.", field: DataColor.tint(1)) { AgentDrawing(shown: shown) }
                tile("Automations", "When this happens, do that: on a schedule, a file, a pull request, an email.", field: Color.dsChip) { AutomationDrawing(shown: shown) }
            }
            VStack(alignment: .leading, spacing: 16) {
                Rectangle().fill(Color.dsLine).frame(height: 0.5)
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .top, spacing: 28) { promises }
                    VStack(alignment: .leading, spacing: 8) { promises }
                }
            }
        }
        .onAppear {
            guard !shown else { return }
            if reduceMotion { shown = true } else { withAnimation(.spring(response: 0.7, dampingFraction: 0.8).delay(0.15)) { shown = true } }
        }
    }

    @ViewBuilder private var promises: some View {
        promise("No account.", "Your keys go to your Keychain.")
        promise("You approve changes.", "You choose how much it may do.")
        promise("Nothing hidden.", "Every step and every cent is shown.")
    }

    private func promise(_ title: String, _ text: String) -> some View {
        Text("\(Text(title).foregroundStyle(Color.dsFg).bold()) \(text)").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
    }

    private func tile<Drawing: View>(_ title: String, _ text: String, field: Color, @ViewBuilder drawing: () -> Drawing) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            drawing()
                .padding(16)
                .frame(maxWidth: .infinity, minHeight: 168, maxHeight: 168)
                .background(field, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                .accessibilityHidden(true)
            Text(title).font(.system(size: 16, weight: .semibold)).padding(.top, 2)
            Text(text).font(.system(size: 13)).lineSpacing(2).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - The drawings

/// A card on a field: the window's fill, softly rounded.
private struct Paper<Content: View>: View {
    var radius: CGFloat = 9
    @ViewBuilder var content: Content
    var body: some View {
        content
            .padding(.horizontal, 10).padding(.vertical, 7)
            .background(Color.dsWin, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
    }
}

/// A line of text, drawn as a bar.
private struct TextLine: View {
    let width: CGFloat
    var body: some View { Capsule().fill(Color.dsFg.opacity(0.16)).frame(width: width, height: 7) }
}

/// Conversations: a question, an answer's lines, and a chart that grows.
private struct ConversationDrawing: View {
    let shown: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Spacer()
                Paper { Text("Compare these 3 quotes").font(.system(size: 11)).foregroundStyle(Color.dsFg) }
            }
            TextLine(width: 120)
            TextLine(width: 92)
            HStack(alignment: .bottom, spacing: 7) {
                ForEach(Array([0.55, 0.95, 0.38].enumerated()), id: \.offset) { i, share in
                    RoundedRectangle(cornerRadius: 3, style: .continuous)
                        .fill(i == 1 ? DataColor.yolk : DataColor.series(3).opacity(0.75))
                        .frame(width: 20, height: 46 * share)
                        .scaleEffect(y: shown ? 1 : 0.05, anchor: .bottom)
                        .animation(.spring(response: 0.6, dampingFraction: 0.75).delay(0.25 + Double(i) * 0.08), value: shown)
                }
            }
            .frame(height: 46, alignment: .bottom)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Projects: a file's change, the removed line and the added one, and the approval it waits on.
private struct ProjectDrawing: View {
    let shown: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("app/checkout/cart.ts").font(.system(size: 10.5, design: .monospaced)).foregroundStyle(Color.dsFg2)
            diffLine("− total = sum(items)", Color.dsRed.opacity(0.16))
            diffLine("+ total = sum(items) − off", Color.dsGreen.opacity(0.2))
                .opacity(shown ? 1 : 0)
                .offset(x: shown ? 0 : -10)
                .animation(.easeOut(duration: 0.45).delay(0.35), value: shown)
            HStack(spacing: 6) {
                Text("Deny").padding(.horizontal, 8).padding(.vertical, 3).background(Color.dsWin, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                Text("Allow").foregroundStyle(Color.dsInvFg).padding(.horizontal, 8).padding(.vertical, 3).background(Color.dsInv, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            }
            .font(.system(size: 11))
            .padding(.top, 8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func diffLine(_ text: String, _ fill: Color) -> some View {
        Text(text).font(.system(size: 10.5, design: .monospaced)).foregroundStyle(Color.dsFg).lineLimit(1)
            .padding(.horizontal, 6).padding(.vertical, 2)
            .background(fill, in: RoundedRectangle(cornerRadius: 3, style: .continuous))
    }
}

/// Agents: a schedule, and the message it sent.
private struct AgentDrawing: View {
    let shown: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Paper {
                HStack(spacing: 8) {
                    Text("8:00").bold()
                    Text("Morning briefing")
                    Spacer(minLength: 4)
                    Text("daily").foregroundStyle(DataColor.series(1))
                }
                .font(.system(size: 11))
            }
            Text("3 pull requests merged overnight. Your 10:30 moved to 11.")
                .font(.system(size: 11)).lineSpacing(1).foregroundStyle(Color.dsFg)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 10).padding(.vertical, 7)
                .background(Color.dsWin, in: UnevenRoundedRectangle(topLeadingRadius: 9, bottomLeadingRadius: 2, bottomTrailingRadius: 9, topTrailingRadius: 9, style: .continuous))
                .frame(maxWidth: 170, alignment: .leading)
                .scaleEffect(shown ? 1 : 0.85, anchor: .bottomLeading)
                .opacity(shown ? 1 : 0)
                .animation(.spring(response: 0.5, dampingFraction: 0.7).delay(0.45), value: shown)
            Text("on Telegram · ran while you slept").font(.system(size: 10.5)).foregroundStyle(Color.dsFg2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Automations: when this happens, do that.
private struct AutomationDrawing: View {
    let shown: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Paper { Text("\(Text("When").foregroundStyle(Color.dsFg2)) a file lands in \(Text("Invoices").bold())").font(.system(size: 11)).foregroundStyle(Color.dsFg).frame(maxWidth: .infinity, alignment: .leading) }
            Image(systemName: "arrow.down").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(maxWidth: .infinity)
                .offset(y: shown ? 0 : -4)
                .animation(.easeOut(duration: 0.4).delay(0.4), value: shown)
            Paper { Text("\(Text("Do").foregroundStyle(Color.dsFg2)) rename it and add it to \(Text("Expenses").bold())").font(.system(size: 11)).foregroundStyle(Color.dsFg).frame(maxWidth: .infinity, alignment: .leading) }
                .opacity(shown ? 1 : 0.35)
                .animation(.easeOut(duration: 0.5).delay(0.55), value: shown)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
