import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

/// Words and small pieces the factory screens share (docs/spec/56 §5, row D of docs/design/factories/concepts).

enum FactoryWords {
    /// "$3", "$2.84", "$0.40".
    static func usd(_ value: Double) -> String {
        value.rounded() == value ? "$\(Int(value))" : String(format: "$%.2f", value)
    }

    /// A pull request's address from the engine, opened only when ContentLink allows it (a web address).
    static func link(_ text: String) -> URL? { URL(string: text).flatMap { ContentLink.allows($0) ? $0 : nil } }

    /// A job waits for you this long at a gate before it's reminded, and then cancelled (SF22; the engine's
    /// WAITING_REMIND_DAYS and WAITING_CANCEL_DAYS).
    static let remindDays = 7
    static let cancelDays = 30

    /// "Cancelled on 18 Jan unless you answer", from when the gate opened.
    static func cancelNote(since iso: String) -> String {
        guard let at = parse(iso) else { return "" }
        let f = DateFormatter()
        f.dateFormat = "d MMM"
        return "It's cancelled on \(f.string(from: at.addingTimeInterval(Double(cancelDays) * 86_400))) unless you answer, its changes kept."
    }

    /// How long a gate has waited, once it's worth saying: "Waiting 9 days · it's cancelled on 18 Jan unless you answer…".
    static func waited(_ gate: FactoryGate) -> String? {
        guard let at = parse(gate.at) else { return nil }
        let days = Int(Date().timeIntervalSince(at) / 86_400)
        if days >= remindDays { return "Waiting \(days) days · \(cancelNote(since: gate.at))" }
        if days >= 1 { return days == 1 ? "Waiting since yesterday" : "Waiting \(days) days" }
        return nil
    }

    /// "This Mac, while it's awake" (SF18), or "On your server" (SF42).
    static func place(_ f: Factory) -> String { f.place == .server ? "On your server" : "This Mac, while it's awake" }

    /// "piopio · Only before merging".
    static func subtitle(_ f: Factory) -> String {
        f.state == .draft ? "\(f.projectName) · \(f.trial.map(ongoing) == true ? "Draft, with a trial" : "Draft, nothing runs")" : "\(f.projectName) · \(asksWords(f.preset))"
    }

    static func preset(_ p: Factory.Preset) -> String {
        switch p {
        case .supervised: "Supervised"
        case .handsOff: "Hands-off"
        case .lightsOut: "Lights out"
        }
    }

    static func asksWords(_ p: Factory.Preset) -> String {
        switch p {
        case .handsOff: "Only before merging"
        case .supervised: "The brief, and before merging"
        case .lightsOut: "Never: it merges by itself"
        }
    }

    /// "Today $2.84 of $15 · resets at midnight".
    static func today(_ f: Factory) -> String {
        "Today \(usd(f.spentTodayUsd)) of \(usd(f.limits.perDayUsd)) · resets at midnight"
    }

    /// 10:31, or "Mon 10:31" before today.
    static func time(_ iso: String) -> String {
        guard let date = parse(iso) else { return "" }
        let f = DateFormatter()
        f.dateFormat = Calendar.current.isDateInToday(date) ? "HH:mm" : "EEE d MMM, HH:mm"
        return f.string(from: date)
    }

    static func parse(_ iso: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }

    static func minutes(_ ms: Double) -> Int { Int((ms / 60_000).rounded()) }

    /// Where the item came from (SF4): "You added it at 10:31".
    static func origin(_ item: FactoryItem) -> String {
        switch item.source {
        case .spec: item.spec.map { "From \($0.file) · \($0.phase), at \(time(item.addedAt))" } ?? "From a spec"
        case .conversation: "Sent from a conversation at \(time(item.addedAt))"
        case .initiative: "From a plan you approved, at \(time(item.addedAt))"
        case .schedule: "On its schedule, at \(time(item.addedAt))"
        case .automation: item.automation.map { "Found by \($0.name), at \(time(item.addedAt))" } ?? "Found by an automation"
        case .queue: "You added it at \(time(item.addedAt))"
        case .github: item.issue.map { "GitHub issue #\($0.number) by \($0.author)\($0.trusted ? "" : ", from outside the repository")\($0.commentsLeftOut > 0 ? " · \($0.commentsLeftOut) outside comment\($0.commentsLeftOut == 1 ? "" : "s") left out" : "")" } ?? "A GitHub issue"
        case .linear, .jira: item.issue.map { "\(FactoryIssues.place($0.tracker)) issue \($0.name) by \($0.author)\($0.trusted ? "" : ", from outside \(FactoryIssues.home($0.tracker))")\(leftOut($0).map { " · \($0)" } ?? "")" } ?? "An issue from a tracker"
        }
    }

    /// Whether the job ended, whatever way.
    static func finished(_ job: FactoryJob) -> Bool { [.shipped, .declined, .cancelled, .failed].contains(job.status) }

    /// A queued item's note: where it came from (SF4).
    static func queued(_ item: FactoryItem) -> String {
        let from: String? = switch item.source {
        case .spec: item.spec.map { "from a spec · \($0.phase)" }
        case .github: item.issue.map { i in ["GitHub, by \(i.author)", i.labels.contains { $0.lowercased() == "priority" } ? "priority" : nil, i.commentsLeftOut > 0 ? "\(i.commentsLeftOut) outside comment\(i.commentsLeftOut == 1 ? "" : "s") left out" : nil].compactMap { $0 }.joined(separator: " · ") }
        case .linear, .jira: item.issue.map { i in [FactoryIssues.place(i.tracker), FactoryIssues.priority(i.priority, i.tracker), leftOut(i)].compactMap { $0 }.joined(separator: " · ") }
        case .conversation: "from a conversation"
        case .schedule: "on its schedule"
        case .initiative: "part of an initiative"
        case .automation: item.automation.map { "from \($0.name), at \(time(item.addedAt))" }
        case .queue: "added by you"
        }
        return [item.requeueOf != nil ? "re-queued" : nil, from].compactMap { $0 }.joined(separator: " · ")
    }

    /// "2 images left out · 1 outside comment left out".
    private static func leftOut(_ i: FactoryItem.Issue) -> String? {
        let parts = [(i.imagesLeftOut ?? 0, "image"), (i.commentsLeftOut, "outside comment")].filter { $0.0 > 0 }.map { "\($0.0) \($0.1)\($0.0 == 1 ? "" : "s") left out" }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// Why an issue was left out (SF6), and when: "An open pull request already fixes it: #430 · Mon 21 Dec, 10:31".
    static func leftOut(_ e: FactoryIntakeEntry) -> String {
        let what = switch e.state {
        case .declined: "Declined\(e.why.map { ": \($0)" } ?? "")"
        default: e.why ?? "Skipped"
        }
        return "\(e.tracker.map { "\(FactoryIssues.place($0)) · " } ?? "")\(what) · \(time(e.updatedAt))"
    }

    /// How a job ended: "Shipped · PR #431 merged by you", "Cancelled by you.", "Declined · not a bug".
    static func ended(_ job: FactoryJob) -> String {
        let pr = job.pr.map { "PR #\($0.number)" }
        switch job.status {
        case .shipped where job.initiative != nil: return "Done · \(FactoryInitiatives.progress(job.initiative!.parts)), and the whole works"
        case .shipped:
            return "Shipped · \(pr.map { "\($0) " } ?? "")\(FactoryLightsOutWords.merged(job))"
        case .declined, .cancelled, .failed:
            let word = job.status == .declined ? "Declined" : job.status == .cancelled ? "Cancelled" : "Failed"
            guard let why = job.why, !why.isEmpty else { return word }
            if job.nothing == true { return why }
            return why.hasPrefix(word) ? why : "\(word) · \(why)"
        default: return ""
        }
    }

    /// Where a failed job stopped and what it said: "Check · git checkout: exit null".
    static func failedWhere(_ job: FactoryJob) -> String {
        let why = job.why?.split(separator: "\n", omittingEmptySubsequences: true).first.map(String.init) ?? ""
        return why.isEmpty ? station(job) : "\(station(job)) · \(why)"
    }

    /// From coming in to ending: "41 min", "2 h 10 min", "3 days".
    static func took(_ job: FactoryJob) -> String? {
        guard let from = parse(job.item.addedAt), let to = job.endedAt.flatMap(parse), to >= from else { return nil }
        let minutes = Int((to.timeIntervalSince(from) / 60).rounded())
        if minutes < 1 { return "<1 min" }
        if minutes < 60 { return "\(minutes) min" }
        if minutes < 24 * 60 { return minutes % 60 == 0 ? "\(minutes / 60) h" : "\(minutes / 60) h \(minutes % 60) m" }
        let days = Int((Double(minutes) / (24 * 60)).rounded())
        return days == 1 ? "1 day" : "\(days) days"
    }

    /// Monday at midnight, as the engine counts this week's shipped jobs.
    static func monday(_ now: Date = Date()) -> Date {
        var calendar = Calendar.current
        calendar.firstWeekday = 2
        return calendar.dateInterval(of: .weekOfYear, for: now)?.start ?? now
    }

    // All factories (§5.1)

    /// Its name without the project, which its group says: "Bug fixer"; your own name for it as it is.
    static func short(_ f: Factory) -> String { f.name == "\(f.playbook.name) in \(f.projectName)" ? f.playbook.name : f.name }

    /// "GitHub issues labeled bug and its queue · Supervised · This Mac".
    static func takes(_ f: Factory) -> String {
        "\(sources(f).isEmpty ? "Its queue" : "\(sources(f).joined(separator: ", ")), and its queue") · \(preset(f.preset)) · \(f.place == .server ? "Your server" : "This Mac")"
    }

    /// Where it takes issues from, besides its queue: "GitHub issues labeled bug", "Linear issues in Engineering".
    static func sources(_ f: Factory) -> [String] {
        [f.sources?.schedule.map { "Work \(FactorySchedules.words(FactorySchedule($0)))" }, f.sources?.github.map { "GitHub issues labeled \($0.label)" }].compactMap { $0 } + FactoryIssues.trackers.compactMap { t in f.source(t).map { "\(FactoryIssues.place(t)) issues in \($0.filter)" } } + [f.sources?.automations.map { $0.count == 1 ? "What an automation finds" : "What \($0.count) automations find" }].compactMap { $0 }
    }

    /// The last thing it did, or why it stopped.
    static func last(_ f: Factory) -> String {
        if f.state == .draft { return f.trial.map { "Tried once on \(name($0)) · \(trial($0))" } ?? "Not active yet" }
        if f.state == .stopped { return "Stopped: \(f.stoppedWhy ?? "by you.")" }
        guard let l = f.last else { return "Nothing done yet" }
        let name = l.name
        let what = switch l.what {
        case .declined where nothing(l): "nothing to do"
        case .shipped: "shipped \(name)"
        case .declined: "\(name) declined"
        case .cancelled: "\(name) cancelled"
        case .failed: "\(name) failed"
        case .station: "\(name): \(l.summary ?? "worked on it")"
        }
        return "Last: \(what) · \(time(l.at))"
    }

    /// Its scheduled work found nothing to do (SF47).
    private static func nothing(_ l: Factory.Last) -> Bool { l.what == .declined && l.summary?.hasPrefix("Nothing to do") == true }

    /// What a trial tried: "#427", or a pasted text's title.
    static func name(_ t: FactoryTrial) -> String { t.name ?? "“\(t.title)”" }

    /// Where a draft's trial is (SF21): "waits for you", "done, ready to look at", "failed".
    static func trial(_ t: FactoryTrial) -> String {
        switch t.status {
        case .waitingYou: t.done ? "done, ready to look at" : "waits for you"
        case .waitingAccept: "waits for your Accept"
        case .queued, .working, .waitingCi, .waitingJobs, .unverified: "running"
        case .failed: "failed"
        case .declined: "declined"
        case .cancelled: "discarded"
        case .shipped: "shipped"
        }
    }

    /// What didn't start when a factory was turned on, and why.
    static func left(_ left: [FactoriesActivateResult.Left]) -> String? {
        guard !left.isEmpty else { return nil }
        // Number 0 is a trial of a pasted text, which has no issue.
        return "It's on. Not started: \(left.map { "\($0.number == 0 ? "the trial" : $0.name) (\($0.why))" }.joined(separator: ", ")).\(left.contains { $0.number > 0 } ? " Issues wait in Intake, to take when you want." : "")"
    }

    static func ongoing(_ t: FactoryTrial) -> Bool { ![.failed, .declined, .cancelled, .shipped].contains(t.status) }

    /// "3 need you · 2 working · 3 queued", "Stopped", "Quiet", "Draft".
    static func state(_ f: Factory) -> String {
        if f.state == .draft { return "Draft" }
        let now = now([f])
        if f.state == .stopped { return now.isEmpty ? "Stopped" : "Stopped · \(now)" }
        if f.hold != nil { return now.isEmpty ? "On hold" : "On hold · \(now)" }
        return now.isEmpty ? "Quiet" : now
    }

    /// What's going on across factories: "3 need you · 2 working · 3 queued".
    static func now(_ list: [Factory]) -> String {
        let sum = { (k: KeyPath<Factory, Int>) in list.reduce(0) { $0 + $1[keyPath: k] } }
        let waiting = sum(\.waiting)
        return [(waiting, waiting == 1 ? "needs you" : "need you"), (sum(\.working), "working"), (sum(\.queued), "queued")].filter { $0.0 > 0 }.map { "\($0.0) \($0.1)" }.joined(separator: " · ")
    }

    /// Under All factories' title: "1 needs you · 2 working · today $5.02 of $30"; today's spend is every line's that's
    /// been on.
    static func across(_ list: [Factory]) -> String {
        let on = list.filter { $0.state != .draft }
        guard !on.isEmpty else { return list.count == 1 ? "1 draft, nothing runs" : "\(list.count) drafts, nothing runs" }
        let now = now(list)
        return "\(now.isEmpty ? "Quiet" : now) · today \(usd(on.reduce(0) { $0 + $1.spentTodayUsd })) of \(usd(on.reduce(0) { $0 + $1.limits.perDayUsd }))"
    }

    /// At the right of its card: "6 shipped this week", "Draft", "Stopped".
    static func mark(_ f: Factory) -> String {
        switch f.state {
        case .draft: "Draft"
        case .stopped: "Stopped"
        case .active where f.hold != nil: "On hold"
        case .active: f.shippedThisWeek == 0 ? "Nothing shipped this week" : "\(f.shippedThisWeek) shipped this week"
        }
    }

    /// With nothing waiting or working: "Quiet · last shipped #139, yesterday".
    @MainActor static func quiet(_ f: Factory) -> String {
        if f.state == .draft { return last(f) }
        guard let l = f.last else { return "\(state(f)) · nothing done yet" }
        let name = l.name
        let what = switch l.what {
        case .declined where nothing(l): "nothing to do"
        case .shipped: "last shipped \(name)"
        case .declined: "last, \(name) declined"
        case .cancelled: "last, \(name) cancelled"
        case .failed: "last, \(name) failed"
        case .station: "last, \(name): \(l.summary ?? "worked on it")"
        }
        let when = MainSidebar.shortTime(l.at)
        return "\(state(f)) · \(what), \(when == "Yesterday" ? "yesterday" : when)"
    }

    /// "#148 Export to CSV", or its title.
    static func named(_ job: FactoryJob) -> String { "\(job.trial == true ? "Trial of " : "")\(job.item.issue.map { "\($0.name) " } ?? "")\(job.item.title)" }

    /// What a job asks of you, after its name.
    static func asks(_ kind: FactoryGate.Kind) -> String {
        switch kind {
        case .brief: "waits for your OK on its brief"
        case .note: "waits for your OK on a note"
        case .ship: "is ready to ship"
        case .returnsUsed: "was sent back twice"
        case .limit: "is at its limit"
        case .unsure: "needs you to check GitHub"
        case .accept: "waits for your Accept"
        case .clarify: "needs a detail from you"
        case .split: "is more than one job"
        case .reproduce: "couldn't be reproduced"
        case .trial: "is done, ready to look at"
        case .itemEnded: "lost its issue: go on?"
        case .plan: "waits for your OK on its plan"
        case .part: "asks what to do without one of its jobs"
        case .whole: "is merged, and doesn't work yet"
        }
    }

    /// "3 files", "1 file".
    static func files(_ n: Int) -> String { n == 1 ? "1 file" : "\(n) files" }

    /// What the job is doing now, for the Line's Working row: "Implement · working".
    static func doing(_ job: FactoryJob) -> String {
        let station = job.stations.first { $0.id == job.station }?.name ?? job.station
        return "\(station) · working"
    }

    /// "PR #482" or "Draft PR #482".
    static func pr(_ job: FactoryJob) -> String? {
        job.pr.map { "\($0.draft ? "Draft PR" : "PR") #\($0.number)" }
    }

    /// What GitHub's checks said on the job's head (SF12): "CI passed", "no CI ran", "CI failed", "CI running · 2 of 3".
    static func ci(_ job: FactoryJob) -> String? {
        guard let ci = job.ci else { return nil }
        switch ci.summary {
        case .passing: return "CI passed"
        case .none: return "no CI ran"
        case .failing: return "CI failed"
        case .pending:
            let done = ci.checks.filter { $0.conclusion != nil }.count
            return ci.checks.isEmpty ? "waiting for CI" : "CI running · \(done) of \(ci.checks.count)"
        }
    }

    /// The station returns go to: the line's last Implement ("Implement", or Bug fixer's "Fix").
    /// `from`: a Check between two Implements goes back to the one before it (SF45).
    static func fixer(_ stations: [FactoryStation], from: String? = nil) -> String {
        let fixes = { (s: FactoryStation) in s.kind == .implement && s.reproduces != true }
        let before = from.flatMap { id in stations.firstIndex { $0.id == id } }.flatMap { stations[..<$0].last(where: fixes) }
        return (before ?? stations.last(where: fixes))?.name ?? "Implement"
    }

    /// The station a note waits at, with its job's name for it: "Design".
    static func station(_ job: FactoryJob) -> String { job.stations.first { $0.id == job.station }?.name ?? job.station }

    /// "3 of 3 proved · 1 not covered", from the evidence (the project's check and the reproduction apart).
    static func proved(_ job: FactoryJob) -> String {
        let reqs = job.evidence.filter { Int($0.requirement) != nil }
        let passed = reqs.filter { $0.result == .passed }.count
        let notCovered = reqs.filter { $0.result == .notCovered }.count
        var parts = ["\(passed) of \(reqs.count) proved"]
        let unverified = reqs.filter { $0.result == .unverified }.count
        if unverified > 0 { parts.append("\(unverified) unverified") }
        if notCovered > 0 { parts.append("\(notCovered) not covered") }
        let scenarios = job.evidence.count { $0.scenario != nil && $0.result == .failed }
        if scenarios > 0 { parts.append("\(scenarios) \(scenarios == 1 ? "scenario" : "scenarios") failed") }
        return parts.joined(separator: " · ")
    }

    /// What a draft lacks to be turned on, as a title (SF19, SF36).
    static func lacks(_ what: FactoryMissing.What) -> String {
        switch what {
        case .project: "The project is gone"
        case .trust: "Trust the project"
        case .origin: "It needs a repository on GitHub"
        case .github: "Sign in to GitHub"
        case .playbook: "The playbook is gone"
        case .packages: "Its packages can't be listed"
        case .linear: "Linear can't be used"
        case .jira: "Jira can't be used"
        }
    }

    /// Why a requirement's evidence counts or doesn't (SF9), in the Ship card's words.
    static func evidence(_ e: FactoryEvidence, _ r: FactoryBrief.Requirement?) -> String {
        if e.scenario != nil { return FactoryScenarios.evidence(e) }
        let critical = r?.critical == true ? "critical · " : ""
        let second = e.attempts > 1 && e.result == .passed ? " · passed on the second try" : ""
        if e.requirement == "reproduction" {
            return e.result == .passed ? "a new test fails on \(e.commit.prefix(7)), where only the test was added" : "no test was proved to show it\(e.why.map { ": \($0)" } ?? "")"
        }
        switch e.result {
        case .passed:
            if e.requirement == "project" {
                if let excused = e.excused, !excused.isEmpty { return "no regressions · \(excused.count == 1 ? "its one failure is a test" : "its \(excused.count) failures are tests") not covered here\(second)" }
                return "passes · no regressions\(second)"
            }
            if e.failedOnBase == true { return "\(critical)the new test failed on the base and passes here\(second)" }
            return "\(critical)\(r?.keepsWorking == true ? "keeps working" : "passes here")\(second)"
        case .failed: return "\(critical)failed: exit \(e.exit)\(e.attempts > 1 ? " twice" : "")"
        case .unverified:
            if e.command.isEmpty { return "\(critical)no command checks it · look yourself" }
            if e.failedOnBase == false { return "\(critical)its test passes on the base too, so it proves nothing" }
            if let why = e.why { return "\(critical)\(why)" }
            return "\(critical)unverified"
        case .notCovered: return "\(critical)can't run here · run it yourself"
        }
    }

    /// A gate's row on the Line: "Ready to ship", "Sent back twice"…
    static func gate(_ kind: FactoryGate.Kind) -> String {
        switch kind {
        case .brief: "Brief ready"
        case .note: "Note ready"
        case .ship: "Ready to ship"
        case .returnsUsed: "Sent back twice"
        case .limit: "At its limit"
        case .unsure: "Check GitHub"
        case .itemEnded: "Its issue is over"
        case .plan: "Plan ready"
        case .part: "A job didn't make it"
        case .whole: "The whole doesn't work yet"
        case .accept: "Accept item"
        case .clarify: "Needs clarifying"
        case .split: "More than one job"
        case .reproduce: "Couldn't reproduce it"
        case .trial: "Trial done"
        }
    }
}

/// The brief as `job.md` holds it (the engine's factories/brief.ts reads it the same way): what changes, the numbered
/// requirements with their checks, and what's left out. Here only to draw it.
struct FactoryBrief {
    struct Requirement: Identifiable {
        let n: Int
        let text: String
        let critical: Bool
        let keepsWorking: Bool
        /// The bug itself: a test shows it before the fix (Bug fixer, SF8).
        let reproduces: Bool
        let command: String?
        var id: Int { n }
    }

    var changes = ""
    var requirements: [Requirement] = []
    var wontDo = ""
    var wontDoItems: [String] = []
    var touches: [String] = []
    var clarify = ""
    var text = ""

    init(_ raw: String) {
        text = raw
        var current = ""
        var parts: [String: [String]] = [:]
        for line in raw.components(separatedBy: .newlines) {
            if line.hasPrefix("#") {
                current = line.trimmingCharacters(in: CharacterSet(charactersIn: "# ")).lowercased()
                continue
            }
            parts[current, default: []].append(line)
        }
        func part(_ prefix: String) -> String {
            parts.first { $0.key.hasPrefix(prefix) }?.value.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        }
        changes = part("what changes")
        wontDo = part("won't do").isEmpty ? part("won’t do") : part("won't do")
        wontDoItems = Self.bullets(wontDo)
        touches = Self.bullets(part("touches"))
        clarify = part("needs clarifying")
        for line in part("done when").components(separatedBy: .newlines) {
            guard let match = line.firstMatch(of: /^\s*(\d+)[.)]\s+(.*)$/) else { continue }
            let body = String(match.2)
            let command = body.firstMatch(of: /[Cc]heck:\s*`([^`]+)`/).map { String($0.1) }
            var plain = body.replacing(/\*\*critical\*\*\s*/, with: "").replacing(/\(?\*\*(keeps working|reproduces)\*\*\)?\s*/, with: "")
            if let at = plain.range(of: "Check:", options: .caseInsensitive) { plain = String(plain[..<at.lowerBound]) }
            plain = plain.replacing("**", with: "").replacing(/\s+([.,;:])/, with: { "\($0.1)" }).replacing(/\s{2,}/, with: " ").trimmingCharacters(in: .whitespaces)
            requirements.append(Requirement(n: Int(match.1) ?? requirements.count + 1, text: plain, critical: body.localizedCaseInsensitiveContains("critical"), keepsWorking: body.localizedCaseInsensitiveContains("keeps working"), reproduces: body.localizedCaseInsensitiveContains("**reproduces**"), command: command))
        }
        if changes.isEmpty, requirements.isEmpty, clarify.isEmpty { changes = raw.trimmingCharacters(in: .whitespacesAndNewlines) }
    }

    private static func bullets(_ section: String) -> [String] {
        section.components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
            .map { $0.replacing(/^[-*•]\s+/, with: "") }
    }

    /// "about 1 min to read".
    var reading: String {
        let words = text.split(whereSeparator: \.isWhitespace).count
        return "about \(max(1, Int((Double(words) / 200).rounded()))) min to read"
    }

    /// First plain sentence of "What changes", for compact cards.
    var summary: String {
        let trimmed = changes.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }
        let firstPara = trimmed.components(separatedBy: "\n\n").first ?? trimmed
        let flat = firstPara.replacing(/\s+/, with: " ").trimmingCharacters(in: .whitespaces)
        if let m = flat.firstMatch(of: /^(.+?[.!?])(?:\s|$)/) { return String(m.1) }
        return flat
    }

    func requirement(_ id: String) -> Requirement? { Int(id).flatMap { n in requirements.first { $0.n == n } } }
}

extension FactoryJob {
    /// Non-blocking remarks Review left for you across review stations (SF56).
    var reviewRemarks: [String] {
        stations.filter { $0.kind == .review }.flatMap { remarks?[$0.id] ?? [] }
    }

    /// True only when every Review station explicitly reported no remarks and no rule is broken (same signal as Lights out).
    var reviewClear: Bool {
        let reviews = stations.filter { $0.kind == .review }
        guard !reviews.isEmpty else { return false }
        let broken = rules.map { !FactoryRuleWords.broken($0).isEmpty } ?? false
        return !broken && reviews.allSatisfy { remarks?[$0.id]?.isEmpty == true }
    }
}

/// One of a job's three ceilings (SF17, SF28): "34 of 90 min" over a thin bar.
struct FactoryMeter: View {
    let label: String
    let fraction: Double

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(label).font(.system(size: 12)).foregroundStyle(Color.dsFg2).monospacedDigit()
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.dsTrack)
                    Capsule().fill(fraction >= 1 ? Color.dsWarn : Color.dsFg2).frame(width: geo.size.width * min(1, max(0, fraction)))
                }
            }
            .frame(height: 3)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
    }
}

/// The three meters of a job: time, turns and dollars against its limits.
struct FactoryMeters: View {
    let job: FactoryJob

    var body: some View {
        HStack(spacing: 20) {
            FactoryMeter(label: "\(FactoryWords.minutes(job.workMs)) of \(job.limits.jobMinutes) min", fraction: job.workMs / Double(job.limits.jobMinutes * 60_000))
            FactoryMeter(label: "\(job.turns) of \(job.limits.jobTurns) turns", fraction: Double(job.turns) / Double(job.limits.jobTurns))
            FactoryMeter(label: "\(FactoryWords.usd(job.usd)) of \(FactoryWords.usd(job.limits.perJobUsd))", fraction: job.usd / job.limits.perJobUsd)
        }
    }
}

/// What a station's kind allows (SF3, Setup's chips): `edit` and `push` dark, since only one station may do each.
struct CapabilityChip: View {
    let capability: FactoryCapability

    var body: some View {
        let strong = capability == .edit || capability == .push
        Text(capability.rawValue)
            .font(.system(size: 11, design: .monospaced))
            .foregroundStyle(strong ? Color.dsInvFg : Color.dsFg2)
            .padding(.horizontal, 5).frame(height: 17)
            .background(strong ? Color.dsInv : Color.dsChip, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
    }
}

/// Passed, failed, or not proof: a requirement's evidence.
struct EvidenceMark: View {
    let result: FactoryEvidence.Result

    var body: some View {
        Group {
            switch result {
            case .passed: Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.dsGreen)
            case .failed: Image(systemName: "xmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.dsRed)
            case .unverified, .notCovered: Text("!").font(.system(size: 13, weight: .bold)).foregroundStyle(Color.dsWarn)
            }
        }
        .frame(width: 14)
    }
}

/// Why a job is worth a closer look (SF44), a reason per line with its files, on Home's card and on the job's page.
struct CloserLookRows: View {
    let look: FactoryLook
    let files: Int
    let quiet: Color

    var body: some View {
        Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 12, verticalSpacing: 4) {
            ForEach(look.reasons, id: \.what) { r in
                GridRow {
                    Text(CloserLook.title(r.what)).foregroundStyle(Color.dsFg).fixedSize()
                    Text.withCode(CloserLook.detail(r, look, files: files), size: 12).foregroundStyle(quiet).fixedSize(horizontal: false, vertical: true)
                        // Takes what the first column leaves; without it the two share the width by halves.
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .help((r.names ?? []).isEmpty ? r.paths.joined(separator: "\n") : (r.names ?? []).joined(separator: "\n"))
                }
            }
        }
        .font(.system(size: 12)).textSelection(.enabled)
    }
}

/// "3 files +86 −12", the diff summary in a small box.
struct DiffSummaryChip: View {
    let diff: [FactoryJob.Diff]

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "doc").font(.system(size: 11)).foregroundStyle(Color.dsFg2)
            Text(FactoryWords.files(diff.count)).foregroundStyle(Color.dsFg)
            Text("+\(diff.reduce(0) { $0 + $1.added })").foregroundStyle(Color.dsGreen)
            Text("−\(diff.reduce(0) { $0 + $1.removed })").foregroundStyle(Color.dsRed)
        }
        .font(.system(size: 12)).monospacedDigit()
        .padding(.horizontal, 8).frame(height: 24)
        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
    }
}

/// A section's label with a note on its right: "Needs you · 2 of 3 · at 3 the line waits for you".
struct FactorySectionHead: View {
    let title: String
    var note = ""

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(title).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg2)
            Spacer()
            if !note.isEmpty { Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
        }
    }
}

/// Text you write for a gate: the brief as you want it, or what should change. Cancel and the answer.
struct FactoryTextSheet: View {
    let title: String
    let note: String
    let action: String
    @State var text: String
    let monospaced: Bool
    let done: (String?) -> Void

    init(title: String, note: String, action: String, text: String = "", monospaced: Bool = false, done: @escaping (String?) -> Void) {
        self.title = title
        self.note = note
        self.action = action
        self._text = State(initialValue: text)
        self.monospaced = monospaced
        self.done = done
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).font(.system(size: 15, weight: .semibold))
            Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            TextEditor(text: $text)
                .font(monospaced ? .system(size: 12.5, design: .monospaced) : .system(size: 13))
                .scrollContentBackground(.hidden)
                .padding(8)
                .background(Color.dsField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                .frame(minHeight: 220)
            HStack {
                Spacer()
                Button("Cancel") { done(nil) }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button(action) { done(text) }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.return, modifiers: .command)
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(20)
        .frame(width: 560)
    }
}

/// A text to read (the brief, the review, a diff), in a sheet. Plain unless `markdown`: what someone outside the
/// repository wrote is never drawn (SF5).
struct FactoryReadSheet: View {
    let title: String
    let text: String
    var monospaced = false
    var markdown = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(title).font(.system(size: 15, weight: .semibold))
                Spacer()
                Button("Done") { dismiss() }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
            }
            Group {
                if markdown, !text.isEmpty {
                    MarkdownDocument(source: .text(text))
                } else {
                    ScrollView {
                        Text(text.isEmpty ? "Nothing here." : text)
                            .font(monospaced ? .system(size: 12, design: .monospaced) : .system(size: 13))
                            .foregroundStyle(Color.dsFg)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                    }
                }
            }
            .background(Color.dsField, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .padding(20)
        .frame(width: 720, height: 560)
    }
}

/// What a sheet on a factory page shows.
struct FactoryReading: Identifiable {
    let title: String
    let text: String
    var monospaced = false
    var markdown = false
    var id: String { title }
}

/// A factory conversation's title: the way back to its job and its factory (docs/spec/56 §5.1), then its step.
struct FactoryTrail: View {
    let factory: Factory
    let at: SessionSummary.Factory
    /// The conversation's: "Implement · Dark mode".
    let title: String

    private var station: String { factory.playbook.stations.first { $0.id == at.station }?.name ?? at.station.capitalized }

    var body: some View {
        HStack(spacing: 6) {
            crumb(FactoryWords.short(factory), .factory(factory.id)).fixedSize()
            chevron
            crumb(FactoryRow.job(title: title, station: station), .factoryJob(at.job)).help("Back to the job")
            chevron
            Text(station).font(.system(size: 13, weight: .semibold)).foregroundStyle(Color.dsFg).fixedSize()
        }
        .lineLimit(1)
    }

    private func crumb(_ name: String, _ target: SidebarItem) -> some View {
        Button { NotificationCenter.default.post(name: .selectItem, object: target.raw) } label: { Text(name) }
            .buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(Color.dsFg2)
    }

    private var chevron: some View {
        Image(systemName: "chevron.right").font(.system(size: 9.5, weight: .semibold)).foregroundStyle(Color.dsFg3).accessibilityHidden(true)
    }
}
