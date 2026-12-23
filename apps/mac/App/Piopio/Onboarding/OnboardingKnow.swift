import AppKit
import PiopioKit
import SwiftUI

/// What other assistants know about you (docs/spec/54 §3.7): Claude Code's notes on this Mac and what Claude or ChatGPT
/// answer when you ask them, a line each to keep or leave out. Nothing is kept until its button is pressed.
struct OnboardingKnow: View {
    @Bindable var model: OnboardingModel
    @State private var showsAll = false
    @State private var copied: OnboardingAssistant?
    @FocusState private var typing: Bool

    private static let few = OnboardingModel.fewFacts
    private var shown: [OnboardingFact] { showsAll ? model.facts : Array(model.facts.prefix(Self.few)) }

    var body: some View {
        if !model.lookedForNotes { Color.clear.frame(height: 1) }
        else if model.asksThem { ask }
        else { review }
    }

    // MARK: Keep or leave out

    private var review: some View {
        VStack(alignment: .leading, spacing: 20) {
            NestTitle(title: "So you don’t have to start over", line: OnboardingFact.line(for: model.facts))
            VStack(spacing: 8) {
                ForEach(shown) { fact in
                    Toggle(isOn: Binding(
                        get: { model.keptFacts.contains(fact.id) },
                        set: { if $0 { model.keptFacts.insert(fact.id) } else { model.keptFacts.remove(fact.id) } })) { Text(fact.text) }
                        .toggleStyle(KeepStyle())
                }
            }
            HStack(spacing: 18) {
                if model.facts.count > shown.count { Button("Show \(model.facts.count - shown.count) more") { showsAll = true } }
                Button(model.facts.contains { $0.from != .claudeCode } ? "Ask another one…" : "Bring what Claude or ChatGPT know…") { model.askAgain() }
            }
            .buttonStyle(NestLinkStyle(size: 14, underlined: true))
            Text("They go in About me, which I read in conversations outside your projects. You can change it in Settings › Memory.")
                .font(.system(size: 13.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            NestError(text: model.error)
        }
        // What you've just pasted is all in view: no line is kept unseen.
        .onAppear { showsAll = model.facts.contains { $0.from != .claudeCode } }
    }

    // MARK: Ask them

    private var ask: some View {
        VStack(alignment: .leading, spacing: 20) {
            NestTitle(title: "Let’s ask them what they know about you")
            HStack(spacing: 4) {
                ForEach([OnboardingAssistant.claude, .chatgpt], id: \.self) { app in
                    let on = model.asked == app
                    Button { model.asked = app } label: {
                        Text(app.name).font(.system(size: 14, weight: .semibold))
                            .padding(.horizontal, 18).padding(.vertical, 7)
                            .background(on ? Color.dsWin : .clear, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .padding(4)
            .background(Color.dsChip, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
            VStack(alignment: .leading, spacing: 8) {
                Text("1. Send \(model.asked.name) this question").font(.system(size: 16, weight: .semibold))
                VStack(alignment: .leading, spacing: 12) {
                    Text(OnboardingAssistant.question).font(.system(size: 14.5)).fixedSize(horizontal: false, vertical: true)
                    Button(copied == model.asked ? "Copied. Now paste it in \(model.asked.name)" : "Copy and Open \(model.asked.name)") {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(OnboardingAssistant.question, forType: .string)
                        copied = model.asked
                        if let url = model.asked.url { NSWorkspace.shared.open(url) }
                    }
                    .buttonStyle(.plain)
                    .font(.system(size: 14, weight: .semibold))
                    .padding(.horizontal, 14).padding(.vertical, 8)
                    .background(Color.dsWin, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                }
                .padding(.horizontal, 16).padding(.vertical, 14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.nestYolk, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("2. Paste the answer here").font(.system(size: 16, weight: .semibold))
                TextEditor(text: $model.answer)
                    .font(.system(size: 15)).scrollContentBackground(.hidden)
                    .focused($typing)
                    .padding(.horizontal, 9).padding(.vertical, 11)
                    .frame(height: 92)
                    .background(alignment: .topLeading) {
                        if model.answer.isEmpty {
                            Text("You like short answers…").font(.system(size: 15)).foregroundStyle(Color.dsFg3)
                                .padding(.horizontal, 14).padding(.vertical, 11).accessibilityHidden(true)
                        }
                    }
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(typing ? Color.dsFg : Color.dsFg3, lineWidth: typing ? 2 : 1))
                    .accessibilityLabel("The answer from \(model.asked.name)")
                Text(model.conversation.map { "I read it with \(model.name(of: $0)). You pick what I keep." } ?? "I read it right here, line by line. You pick what I keep.")
                    .font(.system(size: 13.5)).foregroundStyle(Color.dsFg2)
            }
            NestError(text: model.error)
        }
    }
}

/// A fact to keep (green) or leave out (struck through); VoiceOver reads it as a checkbox.
private struct KeepStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        let on = configuration.isOn
        Button { configuration.isOn.toggle() } label: {
            HStack(spacing: 12) {
                configuration.label
                    .font(.system(size: 15)).foregroundStyle(on ? Color.dsFg : Color.dsFg2).strikethrough(!on)
                    .multilineTextAlignment(.leading).lineLimit(4).fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(on ? "Keep" : "Leave out").font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize()
            }
            .padding(.horizontal, 14).padding(.vertical, 12)
            .background(on ? Color.nestSage : Color.dsChip.opacity(0.7), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(on ? "Keep" : "Leave out")
    }
}
