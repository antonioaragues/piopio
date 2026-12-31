import PiopioKit
import SwiftUI

/// What waits, to correct in place before allowing it (docs/spec/59 §2.1, WC4): each field that can change is a text field
/// or a date picker where its value was; the rest read as in `CallFieldsView`. `edits` holds what isn't saved yet; `save`
/// is called when you leave a field.
public struct CallFieldsEditor: View {
    let fields: [DecisionField]
    @Binding var edits: [String: DecisionFieldValue]
    let save: () -> Void
    /// People as you type them, commas and all.
    @State private var typed: [String: String] = [:]
    @FocusState private var focus: String?
    /// The long text you're in.
    @State private var writing: String?

    public init(_ fields: [DecisionField], edits: Binding<[String: DecisionFieldValue]>, save: @escaping () -> Void) {
        self.fields = fields
        _edits = edits
        self.save = save
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(fields.filter { $0.kind != .text }) { f in
                row(f).padding(.vertical, 6)
                Rectangle().fill(Color(nsColor: DS.line)).frame(height: 1)
            }
            ForEach(fields.filter { $0.kind == .text }) { long($0).padding(.vertical, 9) }
        }
        .font(.system(size: 13))
        .frame(maxWidth: .infinity, alignment: .leading)
        .onChange(of: focus) { old, _ in if old != nil { save() } }
        .onChange(of: fields) { typed = typed.filter { edits[$0.key] != nil } }
        // A picker has no moment of leaving: saved once it's still.
        .task(id: edits.values.compactMap(\.when)) {
            guard edits.values.contains(where: { $0.when != nil }) else { return }
            try? await Task.sleep(for: .milliseconds(700))
            if !Task.isCancelled { save() }
        }
    }

    private func value(_ f: DecisionField) -> DecisionFieldValue { edits[f.id] ?? f.value }

    private func row(_ f: DecisionField) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 0) {
            Text(verbatim: f.label).foregroundStyle(Color(nsColor: DS.fg3)).frame(width: CallFieldsView.label, alignment: .leading)
            VStack(alignment: .leading, spacing: 3) {
                if f.editable == true, let when = value(f).when, when.dates() != nil {
                    pickers(f, when)
                } else if f.editable == true, f.kind != .when {
                    TextField(f.label, text: f.kind == .people ? people(f) : text(f), prompt: Text(f.kind == .people ? "Nobody" : "Empty").foregroundStyle(Color(nsColor: DS.fg3)), axis: .vertical)
                        .textFieldStyle(.plain).labelsHidden()
                        .fontWeight(f.id == "subject" || f.id == "title" ? .medium : .regular)
                        .focused($focus, equals: f.id)
                        .onSubmit(save)
                        .accessibilityLabel(f.label)
                } else {
                    Text(verbatim: f.value.words).textSelection(.enabled)
                }
                if let was = f.was, !was.words.isEmpty {
                    Text(verbatim: "Was \(was.words)").font(.system(size: 12)).foregroundStyle(Color(nsColor: DS.fg3))
                }
                if let changed = f.changedByPiopio {
                    Text(verbatim: changed).font(.system(size: 12)).foregroundStyle(Color(nsColor: DS.fg2)).textSelection(.enabled)
                }
            }
            .foregroundStyle(Color(nsColor: DS.fg))
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .overlay(alignment: .leading) { mark(f) }
    }

    private func pickers(_ f: DecisionField, _ when: DecisionFieldValue.When) -> some View {
        let parts: DatePickerComponents = when.allDay == true ? .date : [.date, .hourAndMinute]
        let start = Binding(get: { when.dates()?.start ?? .now }, set: { edits[f.id] = DecisionFieldValue(when: when.starting($0)) })
        let end = Binding(get: { when.dates()?.end ?? .now }, set: { edits[f.id] = DecisionFieldValue(when: when.ending($0)) })
        return HStack(spacing: 6) {
            DatePicker("Starts", selection: start, displayedComponents: parts)
            Text("–").foregroundStyle(Color(nsColor: DS.fg3))
            DatePicker("Ends", selection: end, displayedComponents: parts)
        }
        .labelsHidden().datePickerStyle(.compact).controlSize(.small)
    }

    /// The text itself; Return starts a new line in it.
    private func long(_ f: DecisionField) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if f.id != "body" && f.id != "text" { Text(verbatim: f.label).foregroundStyle(Color(nsColor: DS.fg3)) }
            if f.editable == true {
                // As tall as its text: the card scrolls, not the text inside it.
                GrowingTextArea(text: text(f), label: f.id == "body" || f.id == "text" ? "Message" : f.label) { on in
                    if on { writing = f.id } else { if writing == f.id { writing = nil }; save() }
                }
                .frame(minHeight: 36, alignment: .top)
            } else {
                Text(verbatim: f.value.words.isEmpty ? "(empty)" : f.value.words)
                    .foregroundStyle(Color(nsColor: f.value.words.isEmpty ? DS.fg3 : DS.fg))
                    .lineSpacing(4).textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .foregroundStyle(Color(nsColor: DS.fg))
        .overlay(alignment: .leading) { mark(f) }
    }

    /// The field you're in; and, quieter, each one Piopio changed (59 WC11).
    private func mark(_ f: DecisionField) -> some View {
        let here = focus == f.id || writing == f.id
        return Rectangle().fill(here ? Color(nsColor: DS.accent) : Color(nsColor: DS.fg3)).frame(width: 2).offset(x: -12)
            .opacity(here || f.changedBy == .piopio ? 1 : 0)
            .accessibilityHidden(here || f.changedBy != .piopio)
            .accessibilityLabel("Changed by Piopio")
    }

    private func text(_ f: DecisionField) -> Binding<String> {
        Binding(get: { value(f).text ?? "" }, set: { edits[f.id] = DecisionFieldValue(text: $0) })
    }

    private func people(_ f: DecisionField) -> Binding<String> {
        Binding(get: { typed[f.id] ?? (value(f).people ?? []).joined(separator: ", ") }, set: {
            typed[f.id] = $0
            edits[f.id] = .people(typed: $0)
        })
    }
}
