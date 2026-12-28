import PiopioKit
import SwiftUI

/// Turning Lights out on asks once (docs/spec/56 SF56): what it will do in your name, and when it asks you all the same.
struct FactoryLightsOutSheet: View {
    let engine: EngineController
    let factory: Factory
    let branch: String
    /// Whether it was turned on.
    let done: (Bool) -> Void
    @State private var busy = false
    @State private var error: String?

    private var asks: [String] {
        [
            "Something critical isn't proved, or a check on GitHub didn't pass",
            "Review found anything to send back or tell you",
            "It changes CI, stored data, agents’ instructions, a key, one of your paths or tests that were there, adds a dependency, or is over \(factory.look?.lines ?? 400) lines",
            "Someone outside wrote its issue, the issue changed, or someone commented on the pull request",
            "The day's budget is spent",
        ]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Turn on Lights out?").font(.system(size: 15, weight: .semibold))
            Text("\(factory.playbook.name) will merge into \(branch) of \(factory.projectName) without asking you. GitHub will show the merges as yours.").font(.system(size: 13)).fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 5) {
                Text("It still asks you when:").font(.system(size: 13, weight: .medium))
                ForEach(asks, id: \.self) { reason in
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text("•").accessibilityHidden(true)
                        Text(reason).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            }
            Text("If one of its merges is reverted within a week, it goes back to Hands-off.\(factory.place == .mac ? " This Mac stays awake while a job works." : "")").font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true) }
            HStack(spacing: 8) {
                Spacer()
                Button("Cancel") { done(false) }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button(busy ? "Turning On…" : "Turn On") { turnOn() }.buttonStyle(PillStyle(kind: .primary)).disabled(busy)
            }
        }
        .padding(20)
        .frame(width: 460)
    }

    private func turnOn() {
        busy = true
        Task {
            defer { busy = false }
            do {
                try await engine.updateFactory(FactoriesUpdateParams(id: factory.id, preset: .lightsOut))
                done(true)
            } catch { self.error = error.localizedDescription }
        }
    }
}
