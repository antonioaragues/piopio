import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// A job page's current station: what it waits on you for, and how you answer it.
extension FactoryJobPage {
    // MARK: The current station

    @ViewBuilder func current(_ job: FactoryJob, _ station: FactoryStation) -> some View {
        switch job.status {
        case .waitingYou, .waitingAccept:
            if let gate = job.gate { gateCard(job, station, gate) }
        case .working:
            card {
                HStack(spacing: 8) {
                    StatusDot(status: .running)
                    Text("\(station.name) · working").font(.system(size: 13, weight: .semibold))
                    Spacer()
                    conversations(job, station)
                }
                Text(station.does).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                FactoryMeters(job: job)
            }
        case .waitingCi:
            card {
                HStack(spacing: 8) {
                    StatusDot(status: .idle)
                    Text("\(station.name) · waiting for CI").font(.system(size: 13, weight: .semibold))
                    Spacer()
                    if let pr = job.pr, let url = FactoryWords.link(pr.url) { Button("\(FactoryWords.pr(job) ?? "PR") on GitHub") { NSWorkspace.shared.open(url) }.buttonStyle(.link).font(.system(size: 13)) }
                }
                Text("GitHub's checks run on \(job.ci.map { String($0.head.prefix(7)) } ?? "the job's commit"). A failure goes back to \(fixer) as one of the \(job.limits.returns) automatic returns; \(factory?.preset == .lightsOut ? "after a pass it merges on its own, unless there's a reason to ask you" : "a pass brings the merge to you"). Waiting holds no place on the line.")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                ciRows(job)
            }
        case .queued:
            card {
                Text("\(station.name) · waits for its turn").font(.system(size: 13, weight: .semibold))
                Text(job.trial == true ? "It starts in a moment." : factory?.whyNotStart ?? "The line starts it next.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            }
        case .failed:
            card {
                Text("\(station.name) · failed").font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsRed)
                Text(job.why ?? "It stopped with an error.").font(.system(size: 13)).foregroundStyle(Color.dsFg).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                Text(job.trial == true ? "Start another from the draft's Setup; the evidence and the patch stay with this one." : "Re-queue makes a fresh job from the item; the evidence and the patch stay with this one.").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            }
        default:
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(station.name).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg2)
                Text(job.why ?? job.status.rawValue).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
            }
            .frame(minHeight: 24)
        }
    }

    func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) { content() }
            .padding(18)
            .settingsRows()
    }

    /// Why it asks you though it could go on by itself.
    @ViewBuilder func becauseBox(_ title: String, _ gate: FactoryGate?) -> some View {
        if let because = gate?.because, !because.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.system(size: 13, weight: .semibold))
                ForEach(because, id: \.self) { Text.withCode($0, size: 13).fixedSize(horizontal: false, vertical: true) }
            }
            .foregroundStyle(Color.dsFg)
            .padding(.horizontal, 12).padding(.vertical, 9).frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
    }

    @ViewBuilder func gateCard(_ job: FactoryJob, _ station: FactoryStation, _ gate: FactoryGate) -> some View {
        switch gate.kind {
        case .brief:
            card {
                Text("\(station.name) · waits for you").font(.system(size: 13, weight: .semibold))
                // Hands-off, and it asks all the same (SF51).
                becauseBox("Why it paused to ask you", gate)
                if let brief { FactoryBriefBody(brief: brief) } else { ProgressView().controlSize(.small) }
                answers {
                    Button("Decline…") { declining = job }.buttonStyle(PillStyle())
                    Button("Edit") { writing = .editBrief }.buttonStyle(PillStyle(kind: .toolbar))
                    Button("Approve") { answer("approve") }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        case .plan:
            card {
                Text("\(station.name) · the plan waits for you").font(.system(size: 13, weight: .semibold))
                Text("Too big for one job. Each of these has its own brief and pull request, and asks you as always. Done when is checked on \(job.base?.branch ?? "your main branch") once they're all merged.")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                if let problems = gate.problems, !problems.isEmpty {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Edit it before you approve it").font(.system(size: 13, weight: .semibold))
                        ForEach(problems, id: \.self) { Text($0).font(.system(size: 12)).fixedSize(horizontal: false, vertical: true) }
                    }
                    .padding(.horizontal, 12).padding(.vertical, 9).frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                }
                if let brief { FactoryBriefBody(brief: brief) } else { ProgressView().controlSize(.small) }
                if let i = job.initiative {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Jobs").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                        FactoryPartRows(parts: i.parts, approved: false) { _ in }
                    }
                    Text(FactoryInitiatives.most(i.parts.count, job: job.limits.perJobUsd, day: job.limits.perDayUsd)).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
                answers {
                    Button("Decline…") { declining = job }.buttonStyle(PillStyle())
                    Button("Make It One Job") { answer("one_job") }.buttonStyle(PillStyle()).help("Specify writes one brief for all of it")
                    if gate.answers.contains("approve") {
                        Button("Edit…") { writing = .editPlan }.buttonStyle(PillStyle(kind: .toolbar)).disabled(brief == nil)
                        Button("Approve") { answer("approve") }.buttonStyle(PillStyle(kind: .primary))
                    } else {
                        Button("Edit…") { writing = .editPlan }.buttonStyle(PillStyle(kind: .primary)).disabled(brief == nil)
                    }
                }
            }
        case .part:
            card {
                Text("\(gate.title) · waits for you").font(.system(size: 13, weight: .semibold))
                Text([gate.said, gate.part.map { FactoryInitiatives.waitFor($0, in: job.initiative?.parts ?? []) }].compactMap { $0 }.joined(separator: " ")).font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                answers {
                    Button("Stop the Initiative") { confirmCancel = true }.buttonStyle(PillStyle())
                    Button("Go On Without It") { answer("without") }.buttonStyle(PillStyle(kind: .toolbar)).help("What waits for it starts without it")
                    Button("Do It Again") { answer("again") }.buttonStyle(PillStyle(kind: .primary)).help("A fresh job for the same part")
                }
            }
        case .whole:
            card {
                Text("The whole doesn't work yet · waits for you").font(.system(size: 13, weight: .semibold))
                Text("\(wholeOn(job)) Every job is merged, and the initiative stays open until this passes.").font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                evidenceRows(job, only: { _ in true })
                notCoveredRows
                answers {
                    Button("Stop the Initiative") { confirmCancel = true }.buttonStyle(PillStyle())
                    Button("Check Again") { answer("check_again") }.buttonStyle(PillStyle(kind: .toolbar)).help("If you fixed it yourself, or it failed by chance")
                    Button("Add a Job to Fix It") { answer("add_fix") }.buttonStyle(PillStyle(kind: .primary)).help("It gets what failed, with its output, and asks for your OK on its brief")
                }
            }
        case .note:
            card {
                Text("\(gate.title) · waits for you").font(.system(size: 13, weight: .semibold))
                Text("The steps after read it as you leave it.").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                if let note {
                    field { DecisionCard.plain(note, mono: false).foregroundStyle(Color.dsFg).lineSpacing(3).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
                } else { ProgressView().controlSize(.small) }
                answers {
                    Button("Edit…") { writing = .editNote }.buttonStyle(PillStyle(kind: .toolbar)).disabled(note == nil)
                    Button("Send Back…") { writing = .sendBackNote }.buttonStyle(PillStyle())
                    Button("Approve") { answer("approve") }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        case .ship, .trial:
            shipCard(job, station)
        case .returnsUsed:
            card {
                Text("\(gate.title) · waits for you").font(.system(size: 13, weight: .semibold))
                Text("Check and Review share \(job.limits.returns) automatic sends back to \(fixer), and both are used. What failed last:")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                evidenceRows(job, only: { $0.result == .failed && FactoryScenarios.mark($0) == .failed })
                if let rules = job.rules, !FactoryRuleWords.broken(rules).isEmpty { FactoryJobRules(rules: rules) }
                answers {
                    cancelButton(job)
                    if gate.answers.contains("requeue") { Button("Re-queue") { answer("requeue") }.buttonStyle(PillStyle()).help("Cancel it, and put a fresh job from the item first in the queue") }
                    Button("Edit the Brief…") { writing = .editBrief }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        case .limit:
            card {
                Text("At its limit · waits for you").font(.system(size: 13, weight: .semibold))
                Text(gate.title).font(.system(size: 13)).foregroundStyle(Color.dsFg)
                FactoryMeters(job: job)
                answers {
                    cancelButton(job)
                    if gate.answers.contains("requeue") { Button("Re-queue") { answer("requeue") }.buttonStyle(PillStyle(kind: .primary)) }
                    // A trial's, when the day's budget was spent.
                    if gate.answers.contains("go_on") { Button("Go On") { answer("go_on") }.buttonStyle(PillStyle(kind: .primary)) }
                }
            }
        case .itemEnded:
            FactoryStrip(symbol: "pause", title: gate.title, note: "The job waits at \(station.name). What it did is kept.", busy: busy) {
                if let url = job.item.issue.flatMap({ FactoryWords.link($0.url) }) { Button(FactoryIssues.open(job.item.issue?.tracker)) { NSWorkspace.shared.open(url) }.buttonStyle(PillStyle(kind: .outline)) }
                Button("Cancel Job") { answer("cancel") }.buttonStyle(PillStyle(kind: .outline))
                Button("Keep Going") { answer("keep_going") }.buttonStyle(PillStyle(kind: .primary))
            }
        case .accept:
            card {
                Text("Accept item · waits for you").font(.system(size: 13, weight: .semibold))
                Text("\(job.item.automation.map { "\(gate.title)\($0.outside ? ", from what others send" : ""). Read it yourself first." } ?? "\(gate.title). No model has read it: read it yourself first.") Accepted, it starts as any job does, and its text stays fenced as outside text.")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                field {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(job.item.title).font(.system(size: 13, weight: .semibold))
                        Text(job.item.body.isEmpty ? "(no description)" : job.item.body).font(.system(size: 13)).foregroundStyle(Color.dsFg).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                    }
                }
                answers {
                    if let url = job.item.issue.flatMap({ FactoryWords.link($0.url) }) { Button(FactoryIssues.open(job.item.issue?.tracker)) { NSWorkspace.shared.open(url) }.buttonStyle(PillStyle(kind: .toolbar)) }
                    if let run = job.item.automation { Button("Open the Run") { item = engine.runPage(run) }.buttonStyle(PillStyle(kind: .toolbar)) }
                    Button("Decline…") { declining = job }.buttonStyle(PillStyle())
                    Button("Accept") { answer("accept") }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        case .clarify:
            card {
                Text("Needs clarifying · waits for you").font(.system(size: 13, weight: .semibold))
                Text("\(station.name) can't go on without an answer:").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                field { Text(Inline.attributed(gate.question ?? gate.title)).font(.system(size: 13)).foregroundStyle(Color.dsFg).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
                if let options = gate.options, !options.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(Array(options.enumerated()), id: \.offset) { _, option in
                            Button {
                                answer("answer", text: option)
                            } label: {
                                Text(option)
                                    .font(.system(size: 13)).foregroundStyle(Color.dsFg)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.horizontal, 12).padding(.vertical, 8)
                                    .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .disabled(busy)
                }
                answers {
                    if let url = job.item.issue.flatMap({ FactoryWords.link($0.url) }) { Button(FactoryIssues.open(job.item.issue?.tracker)) { NSWorkspace.shared.open(url) }.buttonStyle(PillStyle(kind: .toolbar)) }
                    Button("Decline…") { declining = job }.buttonStyle(PillStyle())
                    if gate.answers.contains("post") { Button("Post on the Issue…") { writing = .post }.buttonStyle(PillStyle(kind: .toolbar)) }
                    Button("Answer…") { writing = .answer }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        case .split:
            card {
                Text("More than one job · waits for you").font(.system(size: 13, weight: .semibold))
                Text("\(station.name) found these in it. \(job.trial == true ? "On the line you could split it; a trial goes on with it as one job." : "Split puts each in the queue as an item of its own, with its own brief and pull request.")")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                field {
                    VStack(alignment: .leading, spacing: 5) {
                        ForEach(Array((gate.parts ?? []).enumerated()), id: \.offset) { i, part in
                            HStack(alignment: .firstTextBaseline, spacing: 6) {
                                Text("\(i + 1).").foregroundStyle(Color.dsFg2).monospacedDigit()
                                Text(Inline.attributed(part)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true)
                            }
                            .font(.system(size: 13))
                        }
                    }
                }
                answers {
                    Button("Decline…") { declining = job }.buttonStyle(PillStyle())
                    Button("Keep as One Job") { answer("keep") }.buttonStyle(PillStyle())
                    if gate.answers.contains("split") {
                        Button("Edit…") { writing = .split }.buttonStyle(PillStyle(kind: .toolbar))
                        Button("Split") { answer("split") }.buttonStyle(PillStyle(kind: .primary))
                    }
                }
            }
        case .reproduce:
            card {
                Text("Couldn't reproduce it · waits for you").font(.system(size: 13, weight: .semibold))
                Text("No test shows the bug before a fix. Nothing has been fixed yet. Edit the brief to say how it shows, or go on without that proof: the Ship card will say so.")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                evidenceRows(job, only: { $0.requirement == "reproduction" })
                answers {
                    cancelButton(job)
                    Button("Fix Without It") { answer("go_on") }.buttonStyle(PillStyle(kind: .toolbar))
                    Button("Edit the Brief…") { writing = .editBrief }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        case .unsure:
            card {
                Text("Couldn't tell what happened").font(.system(size: 13, weight: .semibold))
                Text("\(gate.title). Look at the repository's pull requests on GitHub, then say what you saw: Piopio won't open a second one blindly.")
                    .font(.system(size: 13)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true)
                answers {
                    cancelButton(job)
                    Button("It Isn't There") { answer("it_is_not") }.buttonStyle(PillStyle(kind: .toolbar))
                    Button("It's There") { answer("it_is_there") }.buttonStyle(PillStyle(kind: .primary))
                }
            }
        }
    }

    /// A trial's is Discard Trial, asked first: it takes the worktree with it.
    @ViewBuilder func cancelButton(_ job: FactoryJob) -> some View {
        if job.trial == true {
            Button("Discard Trial") { confirmCancel = true }.buttonStyle(PillStyle())
        } else {
            Button("Cancel Job") { answer("cancel") }.buttonStyle(PillStyle())
        }
    }

    /// Text from the item or a station, set apart from the card's own words.
    func field<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    func answers<Content: View>(_ note: String = "", @ViewBuilder _ buttons: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            // How long it has waited, and when it ends by itself (SF22).
            if let gate = job?.gate, let waited = FactoryWords.waited(gate) {
                Text(waited).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            answersRow(note, buttons)
        }
    }

    func answersRow<Content: View>(_ note: String, _ buttons: () -> Content) -> some View {
        HStack(spacing: 8) {
            if !note.isEmpty { Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            Spacer()
            buttons()
        }
        .disabled(busy)
        .padding(.top, 2)
    }
}
