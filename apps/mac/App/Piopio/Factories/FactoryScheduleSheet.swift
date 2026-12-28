import PiopioKit
import PiopioTranscript
import SwiftUI

/// Work on a schedule (docs/spec/56 SF46): how often, and what goes into the queue each time. Done keeps it in Setup;
/// Save there makes it count.
struct FactoryScheduleSheet: View {
    let source: FactorySchedule?
    let done: (FactorySchedule?) -> Void
    @State private var draft: ScheduleDraft

    init(source: FactorySchedule?, done: @escaping (FactorySchedule?) -> Void) {
        self.source = source
        self.done = done
        _draft = State(initialValue: source.map(ScheduleDraft.init) ?? ScheduleDraft())
    }

    private var time: Binding<Date> {
        Binding {
            Calendar.current.date(bySettingHour: draft.hour, minute: draft.minute, second: 0, of: Date()) ?? Date()
        } set: {
            let c = Calendar.current.dateComponents([.hour, .minute], from: $0)
            draft.hour = c.hour ?? 9
            draft.minute = c.minute ?? 0
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Work on a schedule").font(.system(size: 15, weight: .semibold))
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Text("Every").font(.system(size: 13))
                    Spacer()
                    Picker("How often", selection: $draft.every) {
                        Text("Day").tag(FactorySchedule.Every.day)
                        Text("Weekday").tag(FactorySchedule.Every.weekday)
                        Text("Week").tag(FactorySchedule.Every.week)
                        Text("Month").tag(FactorySchedule.Every.month)
                    }
                    .labelsHidden().fixedSize()
                    if draft.every == .week {
                        Picker("Day of the week", selection: $draft.weekday) {
                            ForEach(0..<7, id: \.self) { d in Text(FactorySchedules.days[(d + 1) % 7]).tag((d + 1) % 7) }
                        }
                        .labelsHidden().fixedSize()
                    } else if draft.every == .month {
                        Picker("Day of the month", selection: $draft.monthday) {
                            ForEach(1...28, id: \.self) { Text("Day \($0)").tag($0) }
                        }
                        .labelsHidden().fixedSize()
                    }
                    DatePicker("Time", selection: time, displayedComponents: .hourAndMinute).labelsHidden()
                }
                .padding(.horizontal, 16).padding(.vertical, 9)
                Divider()
                VStack(alignment: .leading, spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("What to do").font(.system(size: 13))
                        Text("goes into the queue each time").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    }
                    TextField("", text: $draft.what, prompt: Text("Tidy up the tests that are skipped").foregroundStyle(Color.dsFg3), axis: .vertical)
                        .textFieldStyle(.plain).font(.system(size: 13)).lineLimit(1...4)
                        .padding(.horizontal, 10).padding(.vertical, 7)
                        .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .accessibilityLabel("What to do")
                }
                .padding(.horizontal, 16).padding(.vertical, 10)
            }
            .settingsRows()
            Text(FactorySchedules.skipped(draft.every)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            HStack {
                Spacer()
                Button("Cancel") { done(nil) }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button("Done") { done(draft.schedule) }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction).disabled(draft.schedule == nil)
            }
        }
        .padding(20)
        .frame(width: 460)
    }
}
