import PiopioKit
import SwiftUI

/// Who it is (docs/spec/54 §3.1).
struct OnboardingHello: View {
    @Environment(\.nestNarrow) private var narrow

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Pío pío.\nI’m Piopio.")
                .font(.system(size: narrow ? 44 : 56, weight: .bold)).tracking(narrow ? -1.4 : -2).lineHeight(.multiple(factor: 1.02))
                .accessibilityAddTraits(.isHeader)
            Text("I live on your Mac and help with what you have there: your files, your code, your apps and the things you keep forgetting.")
                .font(.system(size: 19)).lineSpacing(5).foregroundStyle(Color.dsFg2)
                .frame(maxWidth: 420, alignment: .leading)
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// How it works, in three lines; each shows its scene in the nest (54 §3.2).
struct OnboardingHow: View {
    @Binding var index: Int

    private static let lines = [
        ("You ask, in your own words", "Type, attach a file, or point me at a folder."),
        ("I do the work here, on your Mac", "I read, write, look things up and use your apps."),
        ("I check with you first", "Sending or deleting in your apps always waits for your yes."),
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            NestTitle(title: "You ask. I do it.\nYou have the last word.")
            VStack(spacing: 4) {
                ForEach(Array(Self.lines.enumerated()), id: \.offset) { i, line in
                    Button { index = i } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(line.0).font(.system(size: 17, weight: .semibold)).foregroundStyle(Color.dsFg)
                            Text(line.1).font(.system(size: 14.5)).foregroundStyle(Color.dsFg2)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 16).padding(.vertical, 14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(index == i ? Color.nestYolk : .clear, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(index == i ? .isSelected : [])
                }
            }
            .padding(.horizontal, -16)
        }
    }
}

/// What you'd like a hand with (54 §3.3).
struct OnboardingWants: View {
    let model: OnboardingModel

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            NestTitle(title: "What would you like a hand with?", line: "Choose as many as you like. It only changes what I suggest.")
            Grid(horizontalSpacing: 10, verticalSpacing: 10) {
                GridRow { tile(.software); tile(.paperwork) }
                GridRow { tile(.writing); tile(.watching) }
            }
        }
    }

    private func tile(_ want: OnboardingWant) -> some View {
        let on = model.wants.contains(want)
        return Button { model.toggle(want) } label: {
            VStack(alignment: .leading, spacing: 3) {
                Text(want.title).font(.system(size: 16, weight: .semibold)).foregroundStyle(Color.dsFg)
                Text(want.line).font(.system(size: 13.5)).foregroundStyle(Color.dsFg2)
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding(16)
            .frame(maxWidth: .infinity, minHeight: 104, alignment: .topLeading)
            .modifier(NestChoice(on: on))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}
