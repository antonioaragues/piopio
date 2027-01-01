import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

/// Issues from Linear or Jira (docs/spec/56 SF32, SF34): which issues come in, and what's written there as the job goes: nothing
/// unless you turn it on. Done keeps it in Setup; Save there makes it count.
struct FactoryTrackerSheet: View {
    let engine: EngineController
    let factory: Factory
    let tracker: FactoryTracker
    let source: FactoryTrackerSource?
    let done: (FactoryTrackerSource?) -> Void
    @State private var draft = TrackerDraft()
    @State private var choices: FactoriesTrackerResult?
    @State private var reading = false
    @State private var previewing: FactoryTrackerSource?
    @State private var error: String?
    /// Your own JQL as Jira last answered it: how many match, or what it said.
    @State private var matched: Int?
    @State private var queryError: String?
    @State private var checking = false
    /// On your server: where its events go, and the secret they're signed with (FA-5b).
    @State private var hook: FactoriesEventsResult?
    @State private var hookError: String?

    private var place: String { FactoryIssues.place(tracker) }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .firstTextBaseline) {
                Text("Issues from \(place)").font(.system(size: 15, weight: .semibold))
                Spacer()
                if let choices { Text(choices.workspace).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1) }
            }
            if let c = choices {
                VStack(spacing: 0) {
                    row(tracker == .jira ? "Project" : "Team", note: tracker == .jira && draft.ownQuery ? "its site, and the statuses it moves to" : "") { menu($draft.team, c.teams.map { ($0.id, $0.name) }, label: tracker == .jira ? "Project" : "Team") }
                    Divider()
                    if tracker == .jira {
                        row("Filter") {
                            Picker("Filter", selection: $draft.ownQuery) {
                                Text("Project, label, status, person").tag(false)
                                Text("My own JQL").tag(true)
                            }
                            .labelsHidden().pickerStyle(.radioGroup).horizontalRadioGroupLayout()
                        }
                        Divider()
                    }
                    if tracker == .jira && draft.ownQuery {
                        ownQuery
                    } else {
                        row("Label") {
                            // Jira doesn't list its labels, so it's typed.
                            if tracker == .jira { field($draft.label, "Label", width: 140) } else { menu($draft.label, any: "Any", labels(c), label: "Label") }
                        }
                        Divider()
                        row("State") { menu($draft.state, any: "Any open", c.states.filter { !["completed", "canceled", "duplicate"].contains($0.type) }.map { ($0.id, $0.name) }, label: "State") }
                        Divider()
                        row("Assigned to") { menu($draft.assignee, any: "Anyone", c.people.map { ($0.id, $0.name) }, label: "Assigned to") }
                    }
                    // A project without story points has nothing to compare; one that was set can still be cleared.
                    if c.estimates != false || !draft.estimate.isEmpty {
                        Divider()
                        row("Leave out estimates over", note: c.estimates == false ? "this project has no story points: clear it" : "too big for one job") { field($draft.estimate, "Leave out estimates over", width: 56) }
                    }
                }
                .settingsRows()
                VStack(spacing: 0) {
                    row("Move the issue as the job goes", note: "Never backwards, and never what \(place) already moved") { toggle($draft.moves, "Move the issue as the job goes") }
                    if draft.moves {
                        let states = c.states.filter { !["canceled", "duplicate"].contains($0.type) }.map { ($0.id, $0.name) }
                        Divider()
                        row("When it starts", inset: true) { menu($draft.started, any: "Don't move it", states, label: "When it starts") }
                        Divider()
                        row("When its pull request opens", inset: true) { menu($draft.review, any: "Don't move it", states, label: "When its pull request opens") }
                        Divider()
                        row("When it's merged", inset: true) { menu($draft.done, any: "Don't move it", states, label: "When it's merged") }
                    }
                    Divider()
                    row("Keep a comment with where the job is", note: "One per job, edited in place, with the pull request") { toggle($draft.comment, "Keep a comment with where the job is") }
                }
                .settingsRows()
                if factory.place == .server, factory.source(tracker) != nil { events }
                if !c.canWrite, draft.moves || draft.comment {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(factory.place == .server ? "Creating and changing issues is off for \(place) on your server." : "Creating and changing issues is off for \(place) in Settings.").font(.system(size: 12)).foregroundStyle(Color.dsWarn)
                        Button("Connectors…") { openSettings(.connectors) }.buttonStyle(.link).font(.system(size: 12))
                    }
                }
            } else if error == nil {
                HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Reading \(place)…").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }.frame(maxWidth: .infinity, minHeight: 120)
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true) }
            HStack {
                Button("Preview Matches") { take { previewing = $0 } }.buttonStyle(.link).font(.system(size: 13)).disabled(choices == nil || reading)
                    .help("The open issues it would take now, and what it would do with each. Free: no model reads them")
                Spacer()
                Button("Cancel") { done(nil) }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button("Done") { finish() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction).disabled(choices == nil || reading || checking)
            }
        }
        .padding(20)
        .frame(width: 520)
        .task {
            draft = source.map(TrackerDraft.init) ?? TrackerDraft()
            await read()
        }
        .onChange(of: draft.team) { old, _ in if !old.isEmpty, choices != nil { Task { await read() } } }
        .onChange(of: draft.jql) { _, _ in matched = nil; queryError = nil }
        .sheet(item: $previewing) { s in FactoryPreviewSheet(engine: engine, factory: factory, source: .tracker(tracker, s)) { previewing = nil } }
    }

    /// Your own JQL (Jira), used as you type it, and what Jira answers to it now.
    private var ownQuery: some View {
        VStack(alignment: .leading, spacing: 6) {
            TextField("", text: $draft.jql, prompt: Text("project = APP AND sprint in openSprints()").foregroundStyle(Color.dsFg3), axis: .vertical)
                .textFieldStyle(.plain).font(.system(size: 12.5, design: .monospaced)).lineLimit(2...5)
                .padding(8).frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                .accessibilityLabel("JQL")
            HStack(spacing: 6) {
                if checking {
                    ProgressView().controlSize(.mini)
                    Text("Asking Jira…").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                } else if let queryError {
                    Text(queryError).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true)
                } else if let matched {
                    Text("\(matched) \(matched == 1 ? "issue matches" : "issues match") right now").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                } else {
                    Text("Used as you type it. What's done in Jira is left out.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
                if !checking {
                    Text("·").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                    Button(matched == nil && queryError == nil ? "Look" : "Look Again") { Task { _ = await check() } }.buttonStyle(.link).font(.system(size: 12))
                        .disabled(draft.jql.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 9)
    }

    /// Its events (FA-5b): the address and secret to paste in a webhook there, so the server looks at once.
    @ViewBuilder private var events: some View {
        let cloud = engine.cloud
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Events").font(.system(size: 13))
                    Text("\(place) tells your server at once, instead of it looking every 5 minutes.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
                Spacer()
                if hook == nil, hookError == nil { Button("Show Address…") { Task { await loadHook() } }.buttonStyle(.link).font(.system(size: 13)) }
            }
            .padding(.horizontal, 16).padding(.vertical, 9)
            if cloud?.private != nil {
                note("Your server is Private only, so \(place) can't reach it. It looks every 5 minutes.")
            } else if cloud?.fingerprint != nil {
                note("Your server's certificate isn't signed by a public authority, so \(place) won't send to it. It looks every 5 minutes.")
            }
            if let hookError { note(hookError, color: .dsRed) }
            if let hook, let base = cloud?.url {
                Divider()
                copyRow("Address", "\(base.hasSuffix("/") ? String(base.dropLast()) : base)\(hook.path)")
                Divider()
                copyRow("Secret", hook.secret, hidden: true)
                note(tracker == .jira
                    ? "In Jira, an administrator adds a webhook in System › WebHooks, with this address and secret, for issue events."
                    : "In Linear, add a webhook in Settings › API › Webhooks, with this address and secret, for Issues.")
            }
        }
        .settingsRows()
    }

    private func note(_ text: String, color: Color = .dsFg2) -> some View {
        Text(text).font(.system(size: 12)).foregroundStyle(color).fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 16).padding(.bottom, 9).frame(maxWidth: .infinity, alignment: .leading)
    }

    private func copyRow(_ title: String, _ value: String, hidden: Bool = false) -> some View {
        HStack(spacing: 10) {
            Text(title).font(.system(size: 13))
            Spacer()
            Text(hidden ? String(repeating: "•", count: 16) : value).font(.system(size: 12, design: .monospaced)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.middle).textSelection(.enabled)
            Button("Copy") {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(value, forType: .string)
            }
            .buttonStyle(.link).font(.system(size: 12)).accessibilityLabel("Copy the \(title.lowercased())")
        }
        .padding(.horizontal, 16).padding(.vertical, 9)
    }

    private func loadHook() async {
        do {
            hook = try await engine.factoryEvents(factory.id, tracker: tracker)
            hookError = nil
        } catch {
            hookError = error.localizedDescription
        }
    }

    /// Asks Jira what the query matches now; the source, if it can be read.
    private func check() async -> FactoryTrackerSource? {
        guard let choices else { return nil }
        guard case .success(let s) = draft.source(choices, account: source?.account, tracker: tracker) else { take { _ in }; return nil }
        checking = true
        defer { checking = false }
        do {
            let r = try await engine.previewFactory(factory.id, jira: s)
            if let e = r.error { queryError = e; matched = nil; return nil }
            queryError = nil
            matched = r.matches.count
            return s
        } catch {
            queryError = error.localizedDescription
            return nil
        }
    }

    /// Done: your own JQL is kept only once Jira can read it.
    private func finish() {
        guard tracker == .jira, draft.ownQuery else { return take(done) }
        Task { if let s = await check() { error = nil; done(s) } }
    }

    /// The team's labels, with the one it has even when it isn't there any more.
    private func labels(_ c: FactoriesTrackerResult) -> [(String, String)] {
        (draft.label.isEmpty || c.labels.contains(draft.label) ? c.labels : [draft.label] + c.labels).map { ($0, $0) }
    }

    private func take(_ go: (FactoryTrackerSource) -> Void) {
        guard let choices else { return }
        switch draft.source(choices, account: source?.account, tracker: tracker) {
        case .success(let s): error = nil; go(s)
        case .failure(let p): error = p.text
        }
    }

    private func read() async {
        reading = true
        defer { reading = false }
        do {
            var c = try await engine.trackerChoices(tracker, team: draft.team.isEmpty ? nil : draft.team, account: source?.account, factory: factory.place == .server ? factory.id : nil)
            if !c.teams.contains(where: { $0.id == draft.team }), let first = c.teams.first {
                draft.team = first.id
                c = try await engine.trackerChoices(tracker, team: first.id, account: source?.account, factory: factory.place == .server ? factory.id : nil)
            }
            guard !Task.isCancelled else { return }
            if source == nil, draft.label.isEmpty, choices == nil, tracker == .jira || c.labels.contains("factory") { draft.label = "factory" }
            draft.suggest(c)
            choices = c
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func row<Value: View>(_ title: String, note: String = "", inset: Bool = false, @ViewBuilder value: () -> Value) -> some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 13)).foregroundStyle(inset ? Color.dsFg2 : Color.dsFg)
                if !note.isEmpty { Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            }
            Spacer()
            value()
        }
        .padding(.leading, inset ? 30 : 16).padding(.trailing, 16).padding(.vertical, 9)
    }

    private func field(_ text: Binding<String>, _ label: String, width: CGFloat) -> some View {
        TextField("", text: text, prompt: Text("Any").foregroundStyle(Color.dsFg3)).textFieldStyle(.plain).font(.system(size: 13)).multilineTextAlignment(.trailing)
            .padding(.horizontal, 8).frame(width: width, height: 26)
            .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
            .accessibilityLabel(label)
    }

    private func toggle(_ on: Binding<Bool>, _ label: String) -> some View {
        Toggle("", isOn: on).toggleStyle(.switch).controlSize(.small).labelsHidden().accessibilityLabel(label)
    }

    private func menu(_ selection: Binding<String>, any: String? = nil, _ options: [(String, String)], label: String) -> some View {
        Picker(label, selection: selection) {
            if let any { Text(any).tag("") }
            ForEach(options, id: \.0) { Text($0.1).tag($0.0) }
        }
        .labelsHidden().pickerStyle(.menu).fixedSize()
    }
}

extension FactoryTrackerSource: @retroactive Identifiable {
    public var id: String { row }
}
