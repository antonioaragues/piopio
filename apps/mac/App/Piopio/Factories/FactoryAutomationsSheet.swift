import PiopioKit
import PiopioTranscript
import SwiftUI

/// Work from automations (docs/spec/56 SF48): whose findings become items here. One that starts at a time may start jobs
/// without asking; one that an email, a file or a URL starts reads what others send, so it always waits for your Accept.
/// Done keeps it in Setup; Save there makes it count.
struct FactoryAutomationsSheet: View {
    let automations: [Automation]
    let done: ([FactoryAutomation]?) -> Void
    @State private var chosen: [String: Bool]

    init(automations: [Automation], chosen: [FactoryAutomation], done: @escaping ([FactoryAutomation]?) -> Void) {
        self.automations = automations
        self.done = done
        _chosen = State(initialValue: Dictionary(chosen.map { ($0.id, $0.auto == true) }, uniquingKeysWith: { a, _ in a }))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Work from automations").font(.system(size: 15, weight: .semibold))
            if automations.isEmpty {
                Text("You have no automations yet. Make one from Automations, in the sidebar, then choose it here.").font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            } else {
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(Array(automations.enumerated()), id: \.element.id) { i, a in
                            if i > 0 { Divider() }
                            row(a)
                        }
                    }
                    .settingsRows()
                }
                .scrollBounceBehavior(.basedOnSize)
                .frame(maxHeight: 340).fixedSize(horizontal: false, vertical: true)
                Text("Each run that finds something becomes one item. A run with nothing to report adds none.").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                Spacer()
                Button("Cancel") { done(nil) }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button("Done") { done(FactoryAutomations.chosen(automations, chosen)) }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction).disabled(automations.isEmpty)
            }
        }
        .padding(20)
        .frame(width: 520)
    }

    private func row(_ a: Automation) -> some View {
        let on = chosen[a.id] != nil
        return HStack(spacing: 10) {
            Toggle(isOn: Binding { on } set: { chosen[a.id] = $0 ? false : nil }) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(a.name).font(.system(size: 13)).lineLimit(1)
                    Text(FactoryAutomations.note(a, chosen: on)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
                .padding(.leading, 4)
            }
            .toggleStyle(.checkbox)
            Spacer(minLength: 8)
            if on, a.on == .time {
                Text("Start without asking").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize()
                Toggle("", isOn: Binding { chosen[a.id] == true } set: { chosen[a.id] = $0 })
                    .toggleStyle(.switch).controlSize(.small).labelsHidden().accessibilityLabel("Start what \(a.name) finds without asking")
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
    }
}
