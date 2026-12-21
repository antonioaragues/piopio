import AppKit
import PiopioKit

/// Moves an NSAttributedString across isolation domains (immutable once built).
struct SendableText: @unchecked Sendable { let value: NSAttributedString }

/// Renders timeline items to attributed text in the design's transcript style (docs/design 2a, 8a, 8d, 8e).
/// Thread-safe: windows are built off the main thread. Every rendered item ends with a paragraph break
/// (or is empty), so items never share a paragraph.
nonisolated struct ItemRenderer: Sendable {
    /// Compact (Quick Chat): your messages and the action footers are not shown; answers stand alone.
    var compact = false
    /// Edit, Regenerate and Fork make new versions (threads).
    var versions = true
    /// Build sessions (docs/design chat v3): Edit and Retry rewind the conversation, Fork makes a new session, and
    /// your messages offer "Rewind to here".
    var build = false
    /// The conversation waits out a model it can't reach and goes on by itself (docs/spec/58 PU10, §19): such a failed
    /// answer is a quiet line, and the composer's notice holds the actions.
    var waitsForModel = false
    /// The project folder: paths inside it show relative, as chips (the full path in their tooltip).
    var root: String?
    /// Where the conversation's files are kept (`<home>/attachments/<id>`), for images its steps returned.
    var attachments: URL?
    /// Answers with more text after them in the same turn: no action row under them (only the turn's last text has one).
    var midTurn: Set<String> = []
    /// This conversation's side conversations now, and the proposals still open (docs/spec/24): their lines in the
    /// transcript show where each stands.
    var sides: [SideInfo] = []
    /// This conversation's subagents now, and the one open beside (docs/spec/37): their rows say where each stands.
    var subagents: [SubagentInfo] = []
    var openSubagent: String?
    /// In a subagent's transcript: who wrote its first message (Piopio), and that message's id.
    var briefFrom: String?
    var briefId: String?
    /// Open proposals (side_propose call ids) and when each expires.
    var openProposals: [String: Date] = [:]
    /// Offers (side_offer call ids) you answered with Do it here: the question and your answer instead of the card.
    var keptHere: Set<String> = []
    /// /learn cards (docs/spec/14 M5): where each stands, and the folded ones you opened again with Review.
    var learned: [String: LearnState] = [:]
    var reviewing: Set<String> = []
    /// Your "Do it here." messages that answered those offers: the offer's box shows the answer, so no bubble.
    var hereReplies: Set<String> = []
    /// The automations that exist now (docs/spec/27); nil until the app says. A card for one that's gone reads
    /// "Removed".
    var automations: Set<String>?
    /// Automations undone from their card here: once gone they read "Undone … Redo" rather than "Removed".
    var undoneAutomations: Set<String> = []
    /// The factories that exist now, and whether each is still a draft (docs/spec/56 §5.4); nil until the app says.
    var factories: [String: Bool]?

    /// Answers 14 (docs/design/card-layout); Quick Chat keeps the compact 13.5.
    private var bodySize: CGFloat { compact ? DS.transcriptSize : 14 }
    private var body: NSFont { .systemFont(ofSize: bodySize) }
    private var mono: NSFont { .monospacedSystemFont(ofSize: 12, weight: .regular) }
    var small: NSFont { .systemFont(ofSize: 12) }
    /// SF line height is ~1.2× its size; this gives the design's 1.6.
    private static let lineHeight: CGFloat = DS.transcriptLineHeight / 1.2

    func render(_ items: some Sequence<TimelineItem>) -> NSAttributedString {
        let out = NSMutableAttributedString()
        for item in items { out.append(render(item)) }
        return out
    }

    func render(_ item: TimelineItem) -> NSAttributedString {
        switch item {
        case .user(let u) where u.id == briefId && briefFrom != nil && !compact:
            // A subagent's brief (docs/spec/37): Piopio wrote it, not you. Open while it's short.
            let card = DisclosureCard(kind: .thinking, title: "From \(briefFrom!) · the brief", body: u.text)
            card.expanded = u.text.count <= 600
            return thinkingCard(card)
        case .user(let u) where u.text.hasPrefix("[Side] "):
            // A side conversation's report (docs/spec/24 §5): a card only while it needs you, else a grey line.
            return compact ? NSAttributedString() : sideReports(u.text)
        case .user(let u) where u.text.hasPrefix("[Task] "):
            // Reports from side conversations and subagents (docs/spec/24 §5, 17 §3): "Message from About page ·
            // finished" or "Result from Explore auth · finished", the answer under it. Several arrive together.
            if compact { return NSAttributedString() }
            // A result that only says how a subagent ended isn't drawn: its row says it (docs/spec/37 SB5).
            return Self.sideNotes(u.text).filter { !Self.endsOnly($0.title) }.reduce(into: NSMutableAttributedString()) { out, n in
                out.append(n.body.isEmpty ? note(n.title) : thinkingCard(DisclosureCard(kind: .thinking, title: n.title, body: n.body)))
            }
        case .user(let u) where u.text.hasPrefix("[Continue] "):
            // Continue after a stop (docs/spec/58 PU3), or after the network came back (PU10): Piopio's note to the model,
            // not your words.
            if compact { return NSAttributedString() }
            return note(u.text.contains("model couldn't be reached") ? "Continued once the model answered again" : "Continued after the stop")
        case .user(let u) where u.text.hasPrefix("[Automation] "):
            // An automation started this conversation (docs/spec/27 §5): "Automation · Weekly brief", what it was told
            // opens under it.
            if compact { return NSAttributedString() }
            let text = String(u.text.dropFirst(13))
            let first = text.split(separator: "\n", maxSplits: 1).first.map(String.init) ?? text
            let name = first.range(of: "“").flatMap { open in first[open.upperBound...].range(of: "”").map { String(first[open.upperBound..<$0.lowerBound]) } } ?? "Automation"
            let body = text.components(separatedBy: "\n\n").dropFirst().joined(separator: "\n\n").trimmingCharacters(in: .whitespacesAndNewlines)
            return thinkingCard(DisclosureCard(kind: .thinking, title: "Automation · \(name)", body: body.isEmpty ? first : body))
        case .user(let u) where u.text.hasPrefix("[Board] ") || u.text.hasPrefix("[Routine] "):
            // A board update or a routine firing (docs/spec/20 §4): an event, not something you wrote. Its first line
            // shows; the report opens under it.
            if compact { return NSAttributedString() }
            let routine = u.text.hasPrefix("[Routine] ")
            let text = String(u.text.dropFirst(routine ? 10 : 8))
            // The plan block above the composer shows each task's state (docs/spec/21 AD9): only what's notable stays a
            // line here, a task sent back or blocked.
            // You chose to work in parallel (docs/spec/26 CL9): one line says so.
            if !routine, text.hasPrefix("The user chose to work in parallel") {
                return note("Working in parallel · Piopio puts the parts on the board")
            }
            if !routine, !Self.notable(text) { return NSAttributedString() }
            let first = text.split(separator: "\n", maxSplits: 1).first.map(String.init) ?? text
            let rest = text.dropFirst(first.count).trimmingCharacters(in: .whitespacesAndNewlines)
            let title = (routine ? "Routine · " : "Board · ") + first
            if rest.isEmpty { return note(title) }
            return thinkingCard(DisclosureCard(kind: .thinking, title: title, body: rest))
        case .user(let u) where hereReplies.contains(u.id):
            // "Do it here." answered an offer: its box above says so.
            return NSAttributedString()
        case .user(let u):
            if compact { return NSAttributedString() }
            let out = NSMutableAttributedString()
            let files = u.attachments ?? []
            // Images with a kept copy show as thumbnails; the other files as chips.
            let pictured = attachments.map { base in files.compactMap { f in f.kind == .image ? f.stored.map { CardImage(url: base.appending(path: $0), stored: $0, name: f.name) } : nil } } ?? []
            if !pictured.isEmpty { out.append(attachmentParagraph(UserImagesAttachment(model: UserImagesModel(images: pictured)), spacing: 6)) }
            let chips = files.filter { $0.kind != .image || $0.stored == nil || attachments == nil }
            if !chips.isEmpty { out.append(fileChips(chips)) }
            out.append(bubble(u.text))
            out.append(userFooter(u))
            return out
        case .assistant(let a):
            let out = NSMutableAttributedString()
            let thinking = a.thoughtInLine == true ? "" : a.parts.filter { $0.isThinking }.map(\.text).joined()
            if !thinking.isEmpty { out.append(thinkingCard(DisclosureCard(kind: .thinking, title: Self.thought(a.thinkingMs), detail: "", body: thinking))) }
            // A new agent's greeting (docs/spec/19 S2) reads as its first message, with no label.
            // A run's message follows its run line (docs/spec/21 D3), which says so; others are marked here.
            if let o = a.outbound, o.from != "greeting", !o.from.hasPrefix("run_") { out.append(note("Sent on its own" + (Self.date(a.at).map { " · " + $0.formatted(date: .omitted, time: .shortened) } ?? ""))) }
            for block in MarkdownStream(text: a.text).blocks { out.append(render(block)) }
            out.append(statusCard(a))
            if a.status != .streaming, !compact, !midTurn.contains(a.id) { out.append(answerFooter(a)) }
            return out
        case .tool(let t) where t.tool == "ask_user":
            return questionCard(t)
        case .tool(let t) where t.tool == "ask_owner":
            // A new agent's question (docs/spec/21 D4): it reads as its message; its answers to tap are above the composer.
            // One the tool refused (an answer too long) was never asked: the model asks again, so it showed up to three times.
            let out = NSMutableAttributedString()
            if t.status == .error { return out }
            if case .number(let n)? = t.args["number"] { out.append(note("Question \(Int(n)) of 3")) }
            for block in MarkdownStream(text: t.args["question"]?.stringValue ?? "").blocks { out.append(render(block)) }
            return out
        case .tool(let t) where t.tool == "ask_agent":
            return agentAnswer(t)
        case .tool(let t) where Self.isPiopioTask(t) && !compact:
            return subagentRow(t)
        case .tool(let t) where t.tool == "side_start" && t.status != .error:
            return sideStarted(t)
        case .tool(let t) where t.tool == "side_handoff" && t.status != .error:
            return sideHandedOff(t)
        case .tool(let t) where t.tool == "side_offer" && t.status == .done:
            return sideOffer(t)
        case .tool(let t) where t.tool == "propose_learnings" && t.status == .done && !compact:
            return learnCard(t)
        case .tool(let t) where (t.tool == "offer_parallel" || t.tool == "offer_repeat") && t.status == .done:
            return offerCard(t)
        case .tool(let t) where (t.tool == "automate" || t.tool == "change_automation") && t.status == .done:
            // Piopio made or changed an automation (docs/spec/27 §4): its card, Open in Automations, and Undo for a new one.
            guard case .automation(let summary, _)? = t.details else { return attachmentParagraph(DisclosureAttachment(card: Self.toolCard(t, root: root))) }
            return automationCard(summary, undoId: nil, changed: t.tool == "change_automation")
        case .tool(let t) where t.tool == "make_factory" && t.status == .done:
            // Piopio made a factory's draft (docs/spec/56 §5.4): its card, Review Draft and Undo.
            guard case .factory(let draft)? = t.details else { return attachmentParagraph(DisclosureAttachment(card: Self.toolCard(t, root: root))) }
            return factoryDraftCard(draft)
        case .tool(let t) where t.tool == "side_propose" && t.status == .done:
            return sideProposal(t)
        case .tool(let t) where t.tool == "propose_plan":
            return attachmentParagraph(DisclosureAttachment(card: DisclosureCard(plan: Self.planContent(t))))
        case .tool(let t) where t.tool == "make_app" && t.status == .running:
            // Its card asks (docs/spec/35 §17); a "Make app running" line above it would only repeat it.
            return NSAttributedString()
        case .tool(let t) where t.tool == "make_app" && t.status == .done && !compact:
            // The app it made, live, as a visual is (docs/spec/35 §17): its page with its data, Open and Pin.
            guard case .files(let files, _)? = t.details, let file = files.first else { return attachmentParagraph(DisclosureAttachment(card: Self.toolCard(t, root: root))) }
            let title = t.args["title"]?.stringValue ?? file.name
            let model = VisualCardModel(itemId: t.id, key: "app:\(file.path)", title: title, html: "", root: root, appPath: file.path)
            return attachmentParagraph(VisualAttachment(model: model), spacing: 14)
        case .tool(let t) where t.tool == "make_image" && (t.status == .running || t.status == .pendingApproval):
            // While it works: the picture's space at the shape asked for, with the time (design A).
            let count = t.args["count"].flatMap { if case .number(let n) = $0 { Int(n) } else { nil } } ?? 1
            let from = t.args["from"]?.arrayValue?.first?.stringValue.flatMap { Self.picturePath($0, root: root) }
            return attachmentParagraph(MadeImagesAttachment(model: MadeImagesModel(making: t.args["aspect"]?.stringValue, count: count, since: Self.date(t.at), from: from)), spacing: 14)
        case .tool(let t) where (t.tool == "present_files" || t.tool == "make_app" || t.tool == "make_image") && t.status == .done:
            // Files the agent handed over: a card per file that opens it (piopio-present). Pictures it made (docs/spec/44)
            // say first which model made them and what they cost.
            guard case .files(let files, let image)? = t.details, !files.isEmpty else { return attachmentParagraph(DisclosureAttachment(card: Self.toolCard(t, root: root))) }
            let out = NSMutableAttributedString()
            // The pictures themselves, with the model and price under them (docs/spec/44 §4, design A), unless one is
            // gone: then the price line and the file cards, which say which.
            if t.tool == "make_image", let pictures = MadeImagesModel(files: files, image: image) {
                return attachmentParagraph(MadeImagesAttachment(model: pictures), spacing: 14)
            }
            if let image { out.append(note(Self.imageLine(image))) }
            for file in files { out.append(attachmentParagraph(FileCardAttachment(model: FileCardModel(file: file, shownPath: Self.relative(file.path, root: root))), spacing: 8)) }
            return out
        case .tool(let t) where t.tool == "show_visual" && t.status != .error:
            // A visual (docs/spec/25): live HTML in a card; until its HTML has arrived, the usual running card.
            guard let html = t.args["html"]?.stringValue, !html.isEmpty else { return attachmentParagraph(DisclosureAttachment(card: Self.toolCard(t, root: root))) }
            let model = VisualCardModel(itemId: t.id, key: t.callId, title: t.args["title"]?.stringValue ?? "", html: html, root: root, makesApps: !compact && (versions || build))
            return attachmentParagraph(VisualAttachment(model: model), spacing: 14)
        case .tool(let t):
            return attachmentParagraph(DisclosureAttachment(card: Self.toolCard(t, root: root)))
        case .system(let s) where s.run != nil:
            // A run (docs/spec/21 D3, design 2a): one quiet line, "Today 8:00 · Automatic run · nothing new"; it opens to
            // its last answer, and "Open" shows the run's own conversation.
            let run = s.run!
            let when = Self.date(s.at).map { Self.dayAndTime($0) } ?? ""
            if let origin = run.automation, !compact {
                // An automation's run (the handoff's screen 2): "From Daily price check · 08:00" over what it wrote; it
                // opens the automation. A run that didn't write says how it went under it.
                let out = NSMutableAttributedString(attributedString: originTag(origin, when: when))
                guard !(run.status == .done && run.sent > 0) else { return out }
                let outcome = s.text.components(separatedBy: " · ").dropFirst().joined(separator: " · ")
                guard let summary = run.summary, !summary.isEmpty, run.status != .running else {
                    out.append(note(outcome.capitalizedFirstLetter, dot: run.status == .failed ? DS.amber : nil))
                    return out
                }
                let card = DisclosureCard(kind: .thinking, title: outcome.capitalizedFirstLetter, body: summary)
                card.action = ("Open", .openSession("run:\(run.id)"))
                card.failed = run.status == .failed
                out.append(thinkingCard(card))
                return out
            }
            let title = when.isEmpty ? s.text : "\(when) · \(s.text)"
            guard let summary = run.summary, !summary.isEmpty, run.status != .running else { return note(title, dot: run.status == .failed ? DS.amber : nil) }
            let card = DisclosureCard(kind: .thinking, title: title, body: summary)
            card.action = ("Open", .openSession("run:\(run.id)"))
            card.failed = run.status == .failed
            return thinkingCard(card)
        case .system(let s):
            if s.level == .error { return errorCard(title: s.text, safe: "Nothing was lost.", actions: []) }
            return note(s.text)
        case .compaction:
            return note("Context compacted: older messages were summarized", dot: DS.fg3)
        case .checkpoint:
            // Saved silently before every message (chat v3, 14b): rewinding is an action on your message.
            return NSAttributedString()
        case .steps(let s):
            return attachmentParagraph(DisclosureAttachment(card: Self.stepsCard(s, root: root, attachments: attachments)))
        case .approval(let a):
            return approvalCard(a)
        case .result(let r):
            return resultCard(r)
        case .agentMsg(let m):
            return agentMessage(m)
        }
    }

    /// Something waits on your OK before it acts: a connected app's change, a site, an app to make, an agent's action
    /// (docs/design/approvals, design 2). Waiting, it's the asking card; answered, one grey line in the past tense
    /// ("Saved a draft to **ana@…** in Outlook", "Didn't save the draft to **ana@…** · “your reason”").
    private func approvalCard(_ a: ApprovalItem) -> NSAttributedString {
        if a.status == .pending {
            if compact { return actionCard(title: ApprovalWords(a).plainQuestion) }
            return attachmentParagraph(ApprovalCardAttachment(model: ApprovalCardModel(a)), spacing: 14)
        }
        // A made app's own live card follows, so an allowed make_app leaves nothing.
        if a.tool == "make_app", a.status == .approved { return NSAttributedString() }
        return answeredLine(a)
    }

    /// How an approval was answered (the receipt box, chosen 2026-12-12, docs/design/computer-use/Approved.html A): a
    /// quiet box with ✓ or ✕, the app's icon when the card was about a Mac app, the decision said as a fact, and for
    /// computer use a Change link to its Settings page.
    func answeredLine(_ a: ApprovalItem) -> NSAttributedString {
        let sentence = answeredSentence(a)
        let m = NSMutableAttributedString()
        let (glyph, color): (String, NSColor) = switch a.status {
        case .approved: ("✓", DS.green)
        case .denied: ("✕", DS.red)
        default: ("–", DS.fg3)
        }
        m.append(NSAttributedString(string: glyph + "  ", attributes: [.font: NSFont.systemFont(ofSize: 13, weight: .semibold), .foregroundColor: color]))
        if let id = a.ask?.appId, let icon = Self.appIcon(id) {
            let attachment = NSTextAttachment()
            attachment.image = icon
            attachment.bounds = CGRect(x: 0, y: -3, width: 16, height: 16)
            m.append(NSAttributedString(attachment: attachment))
            m.append(NSAttributedString(string: "  "))
        }
        m.append(sentence)
        if a.ask?.appId != nil {
            m.append(NSAttributedString(string: "   ", attributes: [.font: NSFont.systemFont(ofSize: 12.5)]))
            m.append(NSAttributedString(string: "Change", attributes: [.font: NSFont.systemFont(ofSize: 12.5), .foregroundColor: DS.fg3, .link: TranscriptAction.openComputerUse.url, .toolTip: "Settings › Tools › Computer use"]))
        }
        return card(m, .approval)
    }

    /// An app's icon by bundle id, for the receipt.
    static func appIcon(_ bundleID: String) -> NSImage? {
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) else { return nil }
        return NSWorkspace.shared.icon(forFile: url.path)
    }

    /// The receipt's sentence: the card's own words in the past tense, or "Allowed" with its title for older cards.
    func answeredSentence(_ a: ApprovalItem) -> NSAttributedString {
        let said = a.reason.flatMap { $0.isEmpty || $0 == "The turn was stopped." ? nil : " · “\($0)”" } ?? ""
        let text: String
        if let ask = a.ask {
            text = switch a.status {
            case .approved: a.editedArgs == nil ? ask.done : "\(ask.done) · with your changes"
            case .denied: ask.notDone + said
            case .expired: "\(ask.notDone) · no answer in 24 hours"
            case .cancelled: "\(ask.notDone) · the turn was stopped"
            case .pending: ask.question
            }
        } else {
            // The ✓ or ✕ before it says how it went: the title alone reads as a statement ("Send to María: “…”").
            let title = a.title.hasSuffix("?") ? String(a.title.dropLast()) : a.title
            text = switch a.status {
            case .pending: title
            case .approved: a.editedArgs == nil ? title : "\(title) · with your changes"
            case .denied: "Not done · \(title)" + said
            case .expired: "No answer in 24 hours, not done · \(title)"
            case .cancelled: "Cancelled · \(title)"
            }
        }
        let m = NSMutableAttributedString(attributedString: ApprovalWords.sentence(text, size: 13, base: DS.fg2, strong: DS.fg))
        m.addAttribute(.font, value: NSFont.systemFont(ofSize: 13), range: NSRange(location: 0, length: m.length))
        m.enumerateAttribute(.foregroundColor, in: NSRange(location: 0, length: m.length)) { value, range, _ in
            if (value as? NSColor) == DS.fg { m.addAttribute(.font, value: NSFont.systemFont(ofSize: 13, weight: .semibold), range: range) }
        }
        return m
    }

    /// "From **Daily price check** · 08:00": a soft capsule above a message an automation sent; it opens the automation.
    func originTag(_ origin: SystemItem.Run.Origin, when: String) -> NSAttributedString {
        let time = when.hasPrefix("Today ") ? String(when.dropFirst(6)) : when
        let link = TranscriptAction.openAutomation(id: origin.id).url
        let base: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 11.5), .foregroundColor: DS.fg2, .link: link, .piopioPill: PillStyle.tag.rawValue, .toolTip: "Open \(origin.name) in Automations"]
        let m = NSMutableAttributedString(string: "\u{2009}\u{2009}\u{2009}From ", attributes: base)
        var bold = base
        bold[.font] = NSFont.systemFont(ofSize: 11.5, weight: .semibold)
        m.append(NSAttributedString(string: origin.name, attributes: bold))
        m.append(NSAttributedString(string: (time.isEmpty ? "" : " · \(time)") + "\u{2009}\u{2009}\u{2009}", attributes: base))
        m.append(NSAttributedString(string: "\n"))
        let p = NSMutableParagraphStyle()
        p.paragraphSpacingBefore = 10
        p.paragraphSpacing = 4
        p.minimumLineHeight = 22
        m.addAttribute(.paragraphStyle, value: p, range: NSRange(location: 0, length: m.length))
        return m
    }

    /// An automation made in the conversation (docs/spec/27 §4, the handoff's creation card): its name, When · Runs as ·
    /// Does · Tells you, where it runs, Open in Automations and Undo. Once it's gone (undone, or removed in Automations)
    /// one line says so, with Redo.
    func automationCard(_ s: AutomationSummary, undoId: String?, changed: Bool = false, undone: Bool = false) -> NSAttributedString {
        let gone = automations.map { !$0.contains(s.id) } ?? false
        if compact { return note(gone ? "Removed · \(s.name)" : "\(changed ? "Changed" : "New automation") · \(s.name)") }
        let state: AutomationCardModel.State = !gone ? .live : (undone || undoneAutomations.contains(s.id)) ? .undone : .removed
        return attachmentParagraph(AutomationCardAttachment(model: AutomationCardModel(summary: s, changed: changed, state: state, undoId: undoId)), spacing: 14)
    }

    /// What a tool changed (06-agents §4.2 RC1): the change, and Undo while it can be undone.
    private func resultCard(_ r: ResultItem) -> NSAttributedString {
        // An agent's automation (docs/spec/27 §4): the same card as Piopio's, with the agent's own Undo.
        if r.card.kind == .automation, let s = r.card.automation {
            return automationCard(s, undoId: r.undo?.status == .available ? r.undo!.id : nil, changed: r.card.title.hasPrefix("Changed"), undone: r.undo?.status == .undone)
        }
        let icon = switch r.card.kind { case .reminder: "◷"; case .message: "✉︎"; default: "✎" }
        let undone = r.undo?.status == .undone
        let m = NSMutableAttributedString(string: "\(icon)  ", attributes: [.font: NSFont.systemFont(ofSize: 12), .foregroundColor: DS.fg3])
        m.append(NSAttributedString(string: r.card.title, attributes: [.font: NSFont.systemFont(ofSize: 12.5, weight: .semibold), .foregroundColor: undone ? DS.fg3 : DS.fg, .strikethroughStyle: undone ? NSUnderlineStyle.single.rawValue : 0]))
        if let undo = r.undo, !compact {
            m.append(NSAttributedString(string: "   ", attributes: [.font: small]))
            switch undo.status {
            case .available: m.append(NSAttributedString(string: "Undo", attributes: [.font: NSFont.systemFont(ofSize: 12, weight: .medium), .foregroundColor: DS.accent, .link: TranscriptAction.undoChange(undoId: undo.id).url, .toolTip: "Reverse this change (for 24 hours)"]))
            case .undone: m.append(NSAttributedString(string: "Undone", attributes: [.font: small, .foregroundColor: DS.fg3]))
            case .failed: m.append(NSAttributedString(string: "Couldn't undo", attributes: [.font: small, .foregroundColor: DS.fg3]))
            case .expired: break
            }
        }
        if let detail = r.card.detail, !detail.isEmpty {
            m.append(NSAttributedString(string: lineSeparator + detail, attributes: [.font: NSFont.systemFont(ofSize: 12.5), .foregroundColor: undone ? DS.fg3 : DS.fg2]))
        }
        // A reminder's whose time, where it runs and who it's for, as an automation's card says it.
        if let meta = r.card.meta, !meta.isEmpty, !undone {
            m.append(NSAttributedString(string: lineSeparator + meta, attributes: [.font: NSFont.systemFont(ofSize: 12), .foregroundColor: DS.fg2]))
        }
        return card(m, .link, lineHeight: 1.5)
    }

    /// Piopio's offers (docs/spec/26 CL9, 21 design 5d-3): parallel work for work that divides, or a way to repeat
    /// something.
    private func offerCard(_ t: ToolItem) -> NSAttributedString {
        let reply = { (text: String) in TranscriptAction.reply(text: text) }
        func offer(_ kind: String) -> TranscriptAction { .offer(kind: kind, callId: t.callId) }
        if t.tool == "offer_parallel" {
            var parts = ""
            if case .array(let list)? = t.args["parts"] { parts = list.compactMap(\.stringValue).joined(separator: " · ") }
            return actionCard(title: "This could go faster in parallel", lines: [(t.args["why"]?.stringValue ?? "", DS.fg2), (parts, DS.fg3)],
                              secondary: [CardButton(title: "Do it here, one by one", action: reply("Do it here, one by one."))],
                              primary: CardButton(title: "Work in parallel", action: offer("parallel")))
        }
        let what = t.args["what"]?.stringValue ?? ""
        let when = t.args["when"]?.stringValue ?? ""
        var others: [CardButton] = [CardButton(title: "No", action: reply("No, just this once."))]
        if t.args["cron"]?.stringValue != nil { others.append(CardButton(title: "Just a routine here", action: offer("routine"))) }
        return actionCard(title: "Make this happen on its own?", lines: [([when, what].filter { !$0.isEmpty }.joined(separator: ": "), DS.fg2)],
                          secondary: others, primary: CardButton(title: "Make it an agent", action: offer("agent")))
    }

    /// One or more side conversations' reports (they arrive together when several finish in a burst), each as
    /// "Message from <title> · <what happened>" and its quoted answer.
    static func sideNotes(_ text: String) -> [(title: String, body: String)] {
        // Each report starts with [Side] or [Task], “Title” (id) and what happened; several are joined by a blank line.
        let pattern = try! NSRegularExpression(pattern: "(?:^|\\n\\n)\\[(Side|Task)\\] ")
        let ns = text as NSString
        let matches = pattern.matches(in: text, range: NSRange(location: 0, length: ns.length))
        let reports: [(task: Bool, text: String)] = matches.isEmpty
            ? [(false, text)]
            : matches.enumerated().map { i, m in
                let end = i + 1 < matches.count ? matches[i + 1].range.location : ns.length
                let start = m.range.location + m.range.length
                return (ns.substring(with: m.range(at: 1)) == "Task", ns.substring(with: NSRange(location: start, length: end - start)))
            }
        return reports.map { kind, report in
            let first = report.split(separator: "\n", maxSplits: 1).first.map(String.init) ?? report
            let body = report.dropFirst(first.count).trimmingCharacters(in: .whitespacesAndNewlines)
                .split(separator: "\n", omittingEmptySubsequences: false).map { $0.hasPrefix("> ") ? String($0.dropFirst(2)) : String($0) }.joined(separator: "\n")
            var title = first
            if let open = first.firstIndex(of: "“"), let close = first[open...].firstIndex(of: "”") {
                let name = first[first.index(after: open)..<close]
                var what = String(first[first.index(after: close)...]).trimmingCharacters(in: .whitespaces)
                if what.hasPrefix("("), let end = what.firstIndex(of: ")") { what = String(what[what.index(after: end)...]).trimmingCharacters(in: .whitespaces) }
                let verb = what.split(whereSeparator: { $0 == "." || $0 == ":" }).first.map(String.init) ?? what
                title = "\(kind ? "Result" : "Message") from \(name) · \(verb.trimmingCharacters(in: .whitespaces))"
            }
            return (title, body)
        }
    }

    /// A board update worth a line in the conversation (AD9): a task sent back, or blocked.
    static func notable(_ boardText: String) -> Bool {
        let first = boardText.split(separator: "\n", maxSplits: 1).first.map(String.init) ?? boardText
        return first.contains(" went back to ") || first.contains(" is blocked") || first.contains(" looks stuck") || first.contains(" is repeating itself")
    }

    /// One of your agents, asked from a conversation (docs/spec/21 D6, design 5c-2): "Rita · joined for this message"
    /// when `@Rita` brought her in, else "Asked Rita"; her answer indented under a rule in her colour.
    private func agentAnswer(_ t: ToolItem) -> NSAttributedString {
        var agent: ToolDetails.Agent?
        var joined = false
        if case .agent(let a, let j, _)? = t.details { agent = a; joined = j == true }
        let name = agent?.name ?? t.args["agent"]?.stringValue ?? "Agent"
        let id = agent?.id ?? ""
        let tint = id.isEmpty ? DS.fg3 : AgentPalette.color(id)
        let head = NSMutableAttributedString()
        head.append(NSAttributedString(string: "●  ", attributes: [.font: NSFont.systemFont(ofSize: 9), .foregroundColor: tint, .baselineOffset: 1]))
        head.append(NSAttributedString(string: joined ? name : "Asked \(name)", attributes: [.font: NSFont.systemFont(ofSize: 13, weight: .semibold), .foregroundColor: DS.fg]))
        let state: String? = switch t.status {
        case .running, .pendingApproval: "  thinking…"
        default: joined ? "  joined for this message" : nil
        }
        if let state { head.append(NSAttributedString(string: state, attributes: [.font: NSFont.systemFont(ofSize: 12.5), .foregroundColor: DS.fg3])) }
        let out = NSMutableAttributedString(attributedString: line(head, paragraph(spacing: 4, before: 8)))
        let answer = (t.output ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.status != .running, !answer.isEmpty else { return out }
        let p = paragraph(spacing: 14, before: 2, indent: 14, tail: 0)
        let body = NSMutableAttributedString(attributedString: card(Inline.ns(answer, font: self.body, color: t.status == .error ? DS.fg2 : DS.fg, lineBreaks: true), .quote, paragraphStyle: p))
        body.addAttribute(.piopioCardTint, value: tint, range: NSRange(location: 0, length: body.length))
        out.append(body)
        return out
    }

    /// A message to or from another agent (06-agents §7 AA5): who, what, the answer once it comes, and the trace.
    private func agentMessage(_ m: AgentMsgItem) -> NSAttributedString {
        let lead: String = switch (m.direction, m.mode) {
        case (.out, .ask): "Asked \(m.toAgent.name)"
        case (.out, _): "Told \(m.toAgent.name)"
        case (.in, .ask): "\(m.fromAgent.name) asks"
        case (.in, .tell): "\(m.fromAgent.name) says"
        case (.in, .reply): "\(m.fromAgent.name) answered (later)"
        }
        let (dot, state): (NSColor, String?) = switch m.status {
        case .waiting?: (DS.accent, "waiting…")
        case .failed?: (DS.fg2, "not sent")
        case .noReply?: (DS.fg3, "no answer yet")
        default: (DS.fg3, nil)
        }
        let out = NSMutableAttributedString(string: "⇄  ", attributes: [.font: NSFont.systemFont(ofSize: 12), .foregroundColor: dot])
        out.append(NSAttributedString(string: lead, attributes: [.font: NSFont.systemFont(ofSize: 12.5, weight: .semibold), .foregroundColor: DS.fg]))
        if let state { out.append(NSAttributedString(string: "  \(state)", attributes: [.font: small, .foregroundColor: dot])) }
        if let trace = m.traceId, !compact {
            out.append(NSAttributedString(string: "   ", attributes: [.font: small]))
            out.append(NSAttributedString(string: "Trace", attributes: [.font: NSFont.systemFont(ofSize: 12, weight: .medium), .foregroundColor: DS.accent, .link: TranscriptAction.openTrace(traceId: trace).url, .toolTip: "Every message between agents in this exchange, with costs"]))
        }
        out.append(NSAttributedString(string: lineSeparator + m.text, attributes: [.font: NSFont.systemFont(ofSize: 12.5), .foregroundColor: DS.fg2]))
        if let reply = m.reply, !reply.isEmpty {
            let who = m.status == .failed ? "" : "\(m.toAgent.name): "
            out.append(NSAttributedString(string: lineSeparator + who + reply, attributes: [.font: NSFont.systemFont(ofSize: 12.5), .foregroundColor: m.status == .failed ? DS.fg2 : DS.fg]))
        }
        return card(out, .link, lineHeight: 1.5)
    }

    /// A turn's activity as one quiet line (chat v3, 14a): "Thought for 3s, edited RESUMEN.md +13 ›", or what's running
    /// now ("Running a command…", "Editing RESUMEN.md…"). It opens to the thought and each step's card.
    static func stepsCard(_ s: StepsItem, root: String? = nil, attachments: URL? = nil) -> DisclosureCard {
        let running = s.tools.first { $0.status == .running }
        let waiting = s.tools.contains { $0.status == .pendingApproval }
        let card = DisclosureCard(kind: .activity, title: "", body: "")
        var nested = s.tools.map { toolCard($0, root: root) }
        // The answer thinking now streams its thought into the line (TranscriptDocument adds it to `thinking`).
        let thinkingNow = s.thinkingLive != nil
        if let thinking = s.thinking, !thinking.isEmpty {
            let thought = DisclosureCard(kind: .thinking, title: thinkingNow ? "Thinking…" : thought(s.thinkingMs), body: thinking.trimmingCharacters(in: .whitespacesAndNewlines))
            thought.glyph = "circle.dashed"
            nested.insert(thought, at: 0)
        }
        card.content = .cards(nested)
        if let attachments {
            card.images = s.tools.flatMap { $0.images ?? [] }.compactMap { image in
                image.stored.map { CardImage(url: attachments.appending(path: $0), stored: $0, name: image.name) }
            }
        }
        card.working = running != nil || (thinkingNow && !waiting)
        card.waiting = waiting
        card.failed = s.tools.contains { $0.status == .error && !ComputerUseText.isFreshLook(tool: $0.tool, output: $0.output) }
        if waiting {
            card.title = "Waiting for you"
        } else if let running, let using = usingApp(s.tools, running: running) {
            card.title = using
        } else if let running {
            let (verb, raw) = toolTitle(running)
            card.title = relative(raw, root: root).isEmpty ? "\(verb)…" : "\(verb) \(relative(raw, root: root))…"
        } else if thinkingNow {
            card.title = "Thinking…"
        } else {
            card.parts = activityParts(s, root: root)
            card.title = card.parts.map { [$0.text, $0.chip].compactMap { $0 }.joined(separator: " ") }.joined(separator: ", ")
        }
        return card
    }

    /// "Thought for 3s" (measured live), or "Thought" for history reloaded from disk.
    static func thought(_ ms: Double?) -> String {
        guard let ms, ms >= 500 else { return "Thought" }
        let s = Int((ms / 1000).rounded())
        return s < 60 ? "Thought for \(s)s" : "Thought for \(s / 60)m \(s % 60)s"
    }

    /// The pieces of a finished activity line, in the order they happened: what it thought, read, edited (+lines),
    /// ran, and anything else (docs/design/activity).
    static func activityParts(_ s: StepsItem, root: String?) -> [ActivityPart] {
        var parts: [ActivityPart] = []
        let tools = s.tools
        if let thinking = s.thinking, !thinking.isEmpty { parts.append(ActivityPart(text: thought(s.thinkingMs).lowercased())) }
        func paths(_ kinds: Set<String>) -> [String] {
            var seen: [String] = []
            // A file it failed to read or change wasn't read or changed: "1 step failed" says so (as Read does).
            for t in tools where kinds.contains(t.tool) && t.status != .denied && t.status != .error {
                let path = relative(t.args["path"]?.stringValue ?? "", root: root)
                if !path.isEmpty, !seen.contains(path) { seen.append(path) }
            }
            return seen
        }
        func group(_ tool: String) -> String { ["read": "read", "edit": "edit", "write": "edit", "bash": "bash"][tool] ?? "rest" }
        var order: [String] = []
        for t in tools where t.status != .denied && !order.contains(group(t.tool)) { order.append(group(t.tool)) }
        let failedCommands = tools.filter { $0.tool == "bash" && $0.status == .error }.count
        for key in order {
            switch key {
            case "read":
                let reads = paths(["read"])
                if reads.count == 1 { parts.append(ActivityPart(text: "read", chip: reads[0], help: reads[0])) }
                else if reads.count > 1 { parts.append(ActivityPart(text: "read \(reads.count) files", help: reads.joined(separator: "\n"))) }
            case "edit":
                let edited = paths(["edit", "write"])
                let added = tools.filter { ["edit", "write"].contains($0.tool) && $0.status != .error }.reduce(0) { n, t in
                    if case .diff(_, let patch)? = t.details { n + DiffLine.parse(patch).added } else { n }
                }
                let verb = tools.contains { $0.tool == "edit" } ? "edited" : "wrote"
                if edited.count == 1 { parts.append(ActivityPart(text: verb, chip: edited[0], added: added > 0 ? added : nil, help: edited[0])) }
                else if edited.count > 1 { parts.append(ActivityPart(text: "\(verb) \(edited.count) files", added: added > 0 ? added : nil, help: edited.joined(separator: "\n"))) }
            case "bash":
                let commands = tools.filter { $0.tool == "bash" && $0.status != .denied }.count
                var text = commands == 1 ? "ran a command" : "ran \(commands) commands"
                if failedCommands > 0 { text += commands == 1 ? " (it failed)" : " (\(failedCommands) failed)" }
                parts.append(ActivityPart(text: text, warning: failedCommands > 0))
            default:
                let rest = tools.filter { group($0.tool) == "rest" && $0.status != .denied }
                parts += activitySummary(rest).map { ActivityPart(text: $0) }
            }
        }
        let denied = tools.filter { $0.status == .denied }.count
        if denied > 0 { parts.append(ActivityPart(text: denied == 1 ? "you denied 1 step" : "you denied \(denied) steps")) }
        let failed = tools.filter { $0.status == .error && $0.tool != "bash" && !ComputerUseText.isFreshLook(tool: $0.tool, output: $0.output) }.count
        if failed > 0 { parts.append(ActivityPart(text: failed == 1 ? "1 step failed" : "\(failed) steps failed", warning: true)) }
        if parts.isEmpty { parts.append(ActivityPart(text: "worked")) }
        parts[0].text = parts[0].text.prefix(1).uppercased() + parts[0].text.dropFirst()
        return parts
    }

    /// A command as it reads best: without a leading `cd` into the project (where the session already is). A `cd`
    /// somewhere else is dropped too and named as `folder`.
    static func displayCommand(_ command: String, root: String?) -> (command: String, folder: String?) {
        let pattern = #"^\s*cd\s+("[^"]+"|'[^']+'|\S+)\s*(&&|;)\s*"#
        guard let match = command.range(of: pattern, options: .regularExpression) else { return (command, nil) }
        var dir = String(command[match]).replacingOccurrences(of: #"^\s*cd\s+"#, with: "", options: .regularExpression)
        dir = dir.replacingOccurrences(of: #"\s*(&&|;)\s*$"#, with: "", options: .regularExpression).trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
        let rest = String(command[match.upperBound...])
        guard !rest.isEmpty else { return (command, nil) }
        if dir == "." { return (rest, nil) }
        // /var and /private/var are the same folder: compare where both really are.
        let real = { (path: String) in URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath().path }
        if let root, real(dir) == real(root) { return (rest, nil) }
        return (rest, URL(fileURLWithPath: dir).lastPathComponent)
    }

    /// A path inside the project, relative to it ("src/app.ts"); anything else as given.
    static func relative(_ path: String, root: String?) -> String {
        guard let root, !root.isEmpty else { return path }
        if path == root { return URL(fileURLWithPath: root).lastPathComponent }
        if path.hasPrefix(root + "/") { return String(path.dropFirst(root.count + 1)) }
        return path
    }

    /// "read README.md, package.json", "edited App.swift", "1 command", "searched the web".
    static func activitySummary(_ tools: [ToolItem]) -> [String] {
        func names(_ kind: Set<String>) -> [String] {
            var seen: [String] = []
            for t in tools where kind.contains(t.tool) {
                let path = t.args["path"]?.stringValue ?? ""
                let name = (path as NSString).lastPathComponent
                if !name.isEmpty, !seen.contains(name) { seen.append(name) }
            }
            return seen
        }
        func list(_ verb: String, _ items: [String]) -> String? {
            guard !items.isEmpty else { return nil }
            let shown = items.prefix(3).joined(separator: ", ")
            return items.count > 3 ? "\(verb) \(shown) +\(items.count - 3)" : "\(verb) \(shown)"
        }
        var out: [String] = []
        if let r = list("read", names(["read"])) { out.append(r) }
        if let e = list("edited", names(["edit", "write"])) { out.append(e) }
        let commands = tools.filter { $0.tool == "bash" }.count
        if commands > 0 { out.append("\(commands) command\(commands == 1 ? "" : "s")") }
        let searches = tools.filter { $0.tool == "web_search" }.count
        if searches > 0 { out.append(searches == 1 ? "searched the web" : "searched the web \(searches) times") }
        // A page that didn't load wasn't read (as Read counts them); "1 step failed" says so.
        let pages = tools.filter { $0.tool == "web_fetch" && $0.status != .error }.count
        if pages > 0 { out.append("read \(pages) page\(pages == 1 ? "" : "s")") }
        // Connected apps (docs/spec/12-connectors): what was done, in words.
        let apps: [(Set<String>, String, String)] = [
            (["calendar_events", "calendar_free_time"], "read your calendar", "reading your calendar"),
            (["calendar_create_event", "calendar_update_event", "calendar_delete_event"], "changed your calendar", "changing your calendar"),
            (["mail_search", "mail_read"], "read your mail", "reading your mail"),
            (["mail_draft"], "wrote a draft", "writing a draft"),
            (["mail_send"], "sent an email", "sending an email"),
        ]
        for (names, done, doing) in apps {
            let calls = tools.filter { names.contains($0.tool) }
            guard !calls.isEmpty else { continue }
            out.append(calls.contains { $0.status == .done } ? done : calls.contains { $0.status == .running || $0.status == .pendingApproval } ? doing : done)
        }
        // Computer use (docs/spec/23 §5, design option A): "used Sketch (12 steps)", per app, in order.
        let computer = tools.filter { $0.tool.hasPrefix("computer_") && $0.tool != "computer_apps" }
        var appsUsed: [String] = []
        for t in computer { if let app = t.args["app"]?.stringValue, !appsUsed.contains(app) { appsUsed.append(app) } }
        for app in appsUsed {
            let steps = computer.filter { $0.args["app"]?.stringValue == app }
            let acted = steps.contains { !computerReads.contains($0.tool) }
            out.append("\(acted ? "used" : "looked at") \(app)\(steps.count > 1 ? " (\(steps.count) steps)" : "")")
        }
        let known = Set(["read", "edit", "write", "bash", "web_search", "web_fetch"]).union(apps.flatMap { $0.0 })
        let others = tools.filter { !known.contains($0.tool) && !$0.tool.hasPrefix("computer_") }.count
        if others > 0 { out.append(out.isEmpty ? "\(others) step\(others == 1 ? "" : "s")" : "\(others) more") }
        return out
    }

    // MARK: Messages

    /// Files sent with a message: right-aligned chips above the bubble.
    private func fileChips(_ files: [AttachmentInfo]) -> NSAttributedString {
        let m = NSMutableAttributedString()
        for (i, f) in files.enumerated() {
            if i > 0 { m.append(NSAttributedString(string: "   ", attributes: [.font: small])) }
            // An earlier chat sent along with @ reads CHAT.
            let icon = f.kind == .image ? "▣" : f.mimeType == "application/pdf" ? "PDF" : f.mimeType == "text/x-piopio-conversation" ? "CHAT" : "TXT"
            let start = m.length
            m.append(NSAttributedString(string: "\u{2009}\u{2009}\(icon)  ", attributes: [.font: NSFont.systemFont(ofSize: 9.5, weight: .bold), .foregroundColor: f.mimeType == "application/pdf" ? DS.red : DS.fg3, .piopioPill: PillStyle.file.rawValue]))
            m.append(NSAttributedString(string: f.name + "\u{2009}\u{2009}", attributes: [.font: NSFont.systemFont(ofSize: 12.5, weight: .medium), .foregroundColor: DS.fg, .piopioPill: PillStyle.file.rawValue]))
            // A kept copy opens in the file viewer (roadmap D8).
            if let stored = f.stored {
                let range = NSRange(location: start, length: m.length - start)
                m.addAttribute(.link, value: TranscriptAction.openAttachment(stored: stored).url, range: range)
                m.addAttribute(.toolTip, value: "Open \(f.name)", range: range)
            }
        }
        let p = paragraph(spacing: 10)
        p.alignment = .right
        // The chip reaches past its text: keep its right edge on the bubble's.
        p.tailIndent = -9
        p.lineHeightMultiple = 1.9
        return line(m, p)
    }

    /// Your own words, as typed (no markdown interpretation), in a bubble that hugs the text on the right.
    /// The document sets the indent from `.piopioBubbleWidth` for the current column width.
    private func bubble(_ text: String) -> NSAttributedString {
        let lines = text.replacingOccurrences(of: "\n", with: lineSeparator)
        let attrs: [NSAttributedString.Key: Any] = [.font: body, .foregroundColor: DS.fg]
        let natural = text.split(separator: "\n", omittingEmptySubsequences: false)
            .map { NSAttributedString(string: String($0), attributes: attrs).size().width }
            .max() ?? 0
        // 4 under the bubble: the bubble sits a little below its line box (centred on the glyphs, see CardLayoutFragment).
        let p = paragraph(spacing: 4 + CardLayoutFragment.bubblePadV, before: CardLayoutFragment.bubblePadV + 4, indent: 120, tail: -CardLayoutFragment.bubblePadH)
        if !compact { p.lineHeightMultiple = 1.5 / 1.2 }
        let m = NSMutableAttributedString(attributedString: line(NSAttributedString(string: lines, attributes: attrs), p))
        let all = NSRange(location: 0, length: m.length)
        m.addAttribute(.piopioCard, value: CardStyle.user.rawValue, range: all)
        m.addAttribute(.piopioBubbleWidth, value: NSNumber(value: Double(ceil(natural) + 2)), range: all)
        return m
    }

    /// Error (8d pattern: what happened, what's safe, one primary action) or "Stopped" note under an answer.
    private func statusCard(_ a: AssistantItem) -> NSAttributedString {
        switch a.status {
        case .error:
            if waitsForModel, let kind = a.errorKind, [.network, .provider, .rateLimit].contains(kind) {
                let quiet = NSMutableAttributedString(string: a.error ?? "The model request failed.", attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: DS.fg3])
                if a.errorDetail != nil {
                    quiet.append(NSAttributedString(string: " · ", attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: DS.fg3]))
                    quiet.append(NSAttributedString(string: "Details", attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: DS.fg2, .link: TranscriptAction.showErrorDetail(itemId: a.id).url]))
                }
                return line(quiet, paragraph(spacing: 14, before: 6))
            }
            let auth = a.errorKind == .auth
            var actions: [(String, TranscriptAction, PillStyle)] = []
            if auth {
                actions = [("Open Settings", .openSettings, .primary), ("Retry", .regenerate(itemId: a.id), .primary)]
            } else {
                actions = [("Retry", .regenerate(itemId: a.id), .primary), ("Use another model", .chooseModel, .primary)]
            }
            if a.errorDetail != nil { actions.append(("Details", .showErrorDetail(itemId: a.id), .secondary)) }
            let safe = auth ? "Your message is saved. Update the provider key, then retry." :
                a.errorKind == .context ? "Nothing was lost. Start a new thread, or pick a model with a larger context." :
                "Nothing was changed."
            return errorCard(title: a.error ?? "The model request failed.", safe: safe, actions: actions)
        case .aborted:
            let stopped = NSMutableAttributedString(string: "Stopped", attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: DS.fg3])
            if !compact {
                stopped.append(NSAttributedString(string: " · ", attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: DS.fg3]))
                stopped.append(NSAttributedString(string: "continue", attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: DS.fg2, .link: TranscriptAction.continueAnswer.url]))
            }
            return line(stopped, paragraph(spacing: 14, before: 6))
        case .done, .streaming:
            return NSAttributedString()
        }
    }

    /// An interruption (docs/design/grey 11h): what happened, then what's safe and the next steps as links, in grey.
    private func errorCard(title: String, safe: String, actions: [(String, TranscriptAction, PillStyle)]) -> NSAttributedString {
        let m = NSMutableAttributedString()
        m.append(NSAttributedString(string: title, attributes: [.font: NSFont.systemFont(ofSize: 13.5), .foregroundColor: DS.fg]))
        m.append(NSAttributedString(string: lineSeparator + safe, attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: DS.fg3]))
        for (title, action, style) in actions {
            m.append(NSAttributedString(string: " · ", attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: DS.fg3]))
            m.append(NSAttributedString(string: title, attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: style == .primary ? DS.accent : DS.fg2, .link: action.url]))
        }
        return card(m, .errorCard, lineHeight: 1.5)
    }

    /// A plan in the transcript (docs/spec/09 P1–P3): its details once the engine has them, else its arguments.
    static func planContent(_ t: ToolItem) -> PlanContent {
        let strings = { (key: String) -> [String] in
            guard case .array(let items)? = t.args[key] else { return [] }
            return items.compactMap(\.stringValue)
        }
        var plan = PlanContent(callId: t.callId, summary: t.args["summary"]?.stringValue ?? "", steps: strings("steps"), files: strings("files"), risks: strings("risks"), state: .pending)
        var outcome: ToolDetails.Outcome?
        if case .plan(let summary, let steps, let files, let risks, let answer, let edited, let note)? = t.details {
            plan.summary = summary.isEmpty ? plan.summary : summary
            plan.steps = steps.isEmpty ? plan.steps : steps
            plan.files = files ?? []
            plan.risks = risks ?? []
            outcome = answer
            if answer == .approved { plan.state = edited == true ? .approvedEdited : .approved }
            else if answer == .changes { plan.state = .changes(note) }
            else if answer == .unanswered { plan.state = .unanswered }
        }
        if outcome == nil {
            switch t.status {
            case .running, .pendingApproval: plan.state = .pending
            case .interrupted, .error, .denied: plan.state = .unanswered
            case .done: plan.state = (t.output ?? "").contains("approved") ? .approved : .changes(nil)
            }
        }
        return plan
    }

    /// A question the agent asked (ask_user) and what you answered, kept in the transcript as Cursor and Claude
    /// do; while it waits, the question card above the composer takes the answer.
    private func questionCard(_ t: ToolItem) -> NSAttributedString {
        let question = t.args["question"]?.stringValue ?? ""
        // While it waits, the card above the composer holds the question.
        if t.status == .running || t.status == .pendingApproval { return NSAttributedString() }
        let prefix = "The user answered: "
        let answer = t.output.flatMap { $0.hasPrefix(prefix) ? String($0.dropFirst(prefix.count)) : nil }
        // Once answered, the question and your answer in a box, as Claude keeps them.
        return answeredCard(question: question, answer: answer ?? (t.status == .interrupted ? "Stopped before you answered" : "Not answered"))
    }

    /// A question once answered: a hairline box with what led to it in grey (if anything), the question, and your
    /// answer in grey under it.
    func answeredCard(context: String? = nil, question: String, answer: String) -> NSAttributedString {
        let size: CGFloat = 13.5
        let m = NSMutableAttributedString()
        if let context, !context.isEmpty {
            m.append(NSAttributedString(string: context + lineSeparator, attributes: [.font: NSFont.systemFont(ofSize: 12.5), .foregroundColor: DS.fg3]))
        }
        let q = question.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: lineSeparator)
        m.append(Inline.ns(q, font: .systemFont(ofSize: size), color: DS.fg))
        let a = answer.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "\n", with: lineSeparator)
        m.append(NSAttributedString(string: lineSeparator + a, attributes: [.font: NSFont.systemFont(ofSize: size), .foregroundColor: DS.fg3]))
        return card(m, .link, lineHeight: 1.5)
    }

    /// A grey line in the transcript (docs/design/grey 11h). Only something waiting on you gets the blue dot.
    /// A picture make_image is changing, as the call names it: a path, or a name in the project, its images/ or
    /// ~/Piopio/Images (where the engine looks too, docs/spec/44). Nil when it isn't found (an attachment, say).
    static func picturePath(_ named: String, root: String?) -> URL? {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let candidates = named.hasPrefix("/") ? [named] : [root.map { "\($0)/\(named)" }, root.map { "\($0)/images/\(named)" }, "\(home)/Piopio/Images/\(named)"].compactMap { $0 }
        return candidates.first { FileManager.default.fileExists(atPath: $0) }.map { URL(fileURLWithPath: $0) }
    }

    /// "Nano Banana 2 · $0.04" over the pictures make_image made (docs/spec/44 IG9); a price it wasn't told isn't $0.
    static func imageLine(_ image: ToolDetails.Image) -> String {
        MadeImagesModel.line(image) ?? image.model
    }

    func note(_ text: String, dot: NSColor? = nil) -> NSAttributedString {
        let m = NSMutableAttributedString()
        if let dot { m.append(NSAttributedString(string: "●  ", attributes: [.font: NSFont.systemFont(ofSize: 7), .foregroundColor: dot, .baselineOffset: 1.5])) }
        m.append(NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: DS.fg3]))
        let p = paragraph(spacing: 14, before: 6)
        let out = NSMutableAttributedString(attributedString: line(m, p))
        out.addAttribute(.piopioCard, value: CardStyle.note.rawValue, range: NSRange(location: 0, length: out.length))
        return out
    }

    /// /learn's card (docs/spec/14 M5): waiting, it's the whole card with its choices; written past, not now, saved or
    /// dismissed, one line (Review opens it again in place).
    func learnCard(_ t: ToolItem) -> NSAttributedString {
        guard case .learn(let file, let items)? = t.details, !items.isEmpty else { return attachmentParagraph(DisclosureAttachment(card: Self.toolCard(t, root: root))) }
        let id = t.callId
        let things = "\(items.count) thing\(items.count == 1 ? "" : "s")"
        let plain = { (text: String) in (text, TranscriptAction.learn(kind: "none", callId: id)) }
        let state = learned[id]
        let model: LearnCardModel
        switch state?.status {
        case .saved:
            var links: [(String, TranscriptAction)] = []
            let rules = items.filter { $0.to == .project }.count
            if let f = state?.file { links.append(("\(f) +\(rules)", .openFile(path: root.map { ($0 as NSString).appendingPathComponent(f) } ?? f, line: nil))) }
            if let m = state?.aboutMe, m > 0 { links.append(plain("About me +\(m)")) }
            for name in state?.skills ?? [] { links.append(plain("skill \(name)")) }
            model = LearnCardModel(.folded(callId: id, text: "Learned", links: links, actions: [("Undo", .learn(kind: "undo", callId: id))]))
        case .later where !reviewing.contains(id):
            model = LearnCardModel(.folded(callId: id, text: "Learned · \(things)", links: [plain("not saved")], actions: [("Review", .learn(kind: "review", callId: id)), ("Dismiss", .learn(kind: "dismiss", callId: id))]))
        case .dismissed where !reviewing.contains(id):
            model = LearnCardModel(.folded(callId: id, text: "Learned · \(things)", links: [plain("dismissed")], actions: [("Review", .learn(kind: "review", callId: id))]))
        default:
            model = LearnCardModel(.card(callId: id, file: file, items: items))
        }
        return attachmentParagraph(LearnCardAttachment(model: model), spacing: 14)
    }

    /// The card for a tool call (docs/spec/05-build BR1): edits and writes show their diff (open by default),
    /// bash its command, output and exit code, other tools their output.
    static func toolCard(_ t: ToolItem, root: String? = nil) -> DisclosureCard {
        let (title, raw) = toolTitle(t)
        let detail = relative(raw, root: root)
        // Steps quicker than a tenth of a second show no time.
        let duration = t.durationMs.map { $0 < 100 ? "" : $0 < 1000 ? String(format: "%.1fs", $0 / 1000) : String(format: "%.0fs", $0 / 1000) } ?? (t.status == .running ? "…" : "")
        let failed = t.status == .error && !ComputerUseText.isFreshLook(tool: t.tool, output: t.output)
        let card: DisclosureCard
        switch t.details {
        case .diff(_, let patch) where !patch.isEmpty && !failed:
            let parsed = DiffLine.parse(patch)
            card = DisclosureCard(tool: title, detail: detail, trailing: "", content: .diff(parsed.lines))
            card.added = parsed.added
            card.removed = parsed.removed
            card.expanded = true
        case .todos(let todos):
            let done = todos.filter { $0.status == .done }.count
            let current = todos.first { $0.status == .inProgress }?.text
            card = DisclosureCard(tool: title, detail: "\(done) of \(todos.count) done" + (current.map { " · \($0)" } ?? ""), trailing: "", content: .text(todos.map { "\($0.status == .done ? "✓" : $0.status == .inProgress ? "▸" : "○")  \($0.text)" }.joined(separator: "\n")))
        case .task(let sessionId, let status, let cost):
            var trailing = [String]()
            if status == .error { trailing.append("failed") } else if status == .stopped { trailing.append("stopped") }
            // Non-blocking (docs/spec/17 §3): its result comes back later as a [Task] row.
            else if status == .started { trailing.append("started · its result comes back here") } else if status == .queued { trailing.append("queued") }
            if let cost, cost > 0 { trailing.append(cost < 0.01 ? String(format: "$%.4f", cost) : String(format: "$%.2f", cost)) }
            if trailing.isEmpty, !duration.isEmpty { trailing.append(duration) }
            card = DisclosureCard(tool: title, detail: detail, trailing: trailing.joined(separator: " · "), content: .text(t.output ?? ""))
            if let sessionId { card.action = ("Open", .openSession(sessionId)) }
        case .conversations(let found, let held) where !failed:
            let withheld = held ?? 0
            // Earlier conversations (docs/spec/14 M4): what it looked in, shown, not hidden. Opened, the card lists what
            // it found; the one it read (or a search's only match) opens from the header.
            var trailing = [String]()
            if t.tool == "search_conversations" { trailing.append(found.isEmpty ? "nothing found" : "\(found.count) found") }
            if withheld > 0 { trailing.append("\(withheld) kept on this Mac") }
            if !duration.isEmpty { trailing.append(duration) }
            let lines = found.map { "\($0.kind == .build ? "◇" : "○")  \($0.title)" }
            let note = withheld > 0 ? "\(withheld == 1 ? "One more ran" : "\(withheld) more ran") only on models on this Mac, so this model doesn't see \(withheld == 1 ? "it" : "them"). Bring one in with @, or switch to a local model." : ""
            card = DisclosureCard(tool: title, detail: t.tool == "read_conversation" ? (found.first?.title ?? detail) : detail, trailing: trailing.joined(separator: " · "), content: .text((lines + (note.isEmpty ? [] : ["", note])).joined(separator: "\n")))
            if found.count == 1, let only = found.first { card.action = ("Open", .openConversation(only.id)) }
        case .terminal(_, let exitCode):
            let full = t.args["command"]?.stringValue ?? raw
            let shown = displayCommand(full, root: root)
            var trailing = [String]()
            if let folder = shown.folder { trailing.append("in \(folder)") }
            if let exitCode, exitCode != 0 { trailing.append("exit \(exitCode)") }
            // Ran without asking you because auto review judged it safe: said on the row, and why when opened.
            if t.review != nil { trailing.append("auto-reviewed") }
            if !duration.isEmpty { trailing.append(duration) }
            // Opened: the whole command, then what it printed.
            let output = (t.output ?? "").trimmingCharacters(in: .newlines)
            let review = t.review.map { "# Auto review ran this without asking: \($0)\n" } ?? ""
            card = DisclosureCard(tool: title, detail: detail, trailing: trailing.joined(separator: " · "), content: .terminal(review + "$ \(full)" + (output.isEmpty ? "" : "\n\n\(output)")))
            card.action = ("Copy", .copyText(full))
        default:
            var body = t.output ?? ""
            if t.tool == "propose_plan", case .array(let steps)? = t.args["steps"] {
                body = steps.enumerated().map { "\($0.offset + 1). \($0.element.stringValue ?? "")" }.joined(separator: "\n") + (body.isEmpty ? "" : "\n\n\(body)")
            } else if t.tool == "bash" || t.tool == "codemode" {
                // Older or interrupted calls may not have typed details. Keep their input available too.
                let source = t.args["command"]?.stringValue ?? t.args["code"]?.stringValue ?? t.args["script"]?.stringValue ?? ""
                body = (t.tool == "bash" ? "$ " : "") + source + (body.isEmpty ? "" : "\n\n\(body)")
            } else if t.tool.hasPrefix("mcp__") || title == readableToolName(t.tool) {
                let encoder = JSONEncoder()
                encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
                let arguments = (try? encoder.encode(t.args)).flatMap { String(data: $0, encoding: .utf8) }
                body = "Tool: \(t.tool)" + (arguments.map { "\n\nArguments\n\($0)" } ?? "") + (body.isEmpty ? "" : "\n\nResult\n\(body)")
            }
            card = DisclosureCard(tool: title, detail: detail, trailing: duration, content: .text(body))
            card.expanded = t.tool == "propose_plan"
        }
        card.failed = failed
        card.glyph = glyph(t.tool)
        // Files the agent read or changed open in the viewer (BR4).
        if ["read", "edit", "write"].contains(t.tool), let path = t.args["path"]?.stringValue, t.status != .denied {
            var line: Int?
            if case .number(let offset)? = t.args["offset"] { line = Int(offset) }
            card.action = ("Open", .openFile(path: path, line: line))
        }
        switch t.status {
        case .pendingApproval:
            card.waiting = true
            card.trailing = "waiting for you"
        case .denied: card.trailing = "denied"
        case .interrupted: card.trailing = "stopped"
        default: break
        }
        return card
    }

    /// A file the agent handed over: its name and what it is, opening in the viewer; a missing one says so.
    static func fileCard(_ file: PresentedFile, root: String?) -> DisclosureCard {
        let size = file.size.map { ByteCountFormatter.string(fromByteCount: Int64($0), countStyle: .file) } ?? ""
        let card = DisclosureCard(tool: file.name, detail: file.description ?? relative(file.path, root: root), trailing: file.isMissing ? "not found" : size, content: .text(relative(file.path, root: root)))
        card.glyph = "doc.richtext"
        card.failed = file.isMissing
        if !file.isMissing { card.action = ("Open", .openFile(path: file.path, line: nil)) }
        return card
    }

    /// A step's icon in the activity log.
    static func glyph(_ tool: String) -> String {
        switch tool {
        case "read": "doc.text"
        case "edit", "write": "pencil"
        case "bash", "codemode": "apple.terminal"
        case "grep", "find", "web_search", "tool_search": "magnifyingglass"
        case "ls": "folder"
        case "web_fetch": "globe"
        case "todo": "checklist"
        case "task": "person.2"
        case "propose_plan": "list.number"
        case "present_files": "doc.richtext"
        case "make_image": "photo"
        case "show_visual": "rectangle.3.group"
        case "search_conversations", "read_conversation": "bubble.left.and.text.bubble.right"
        case "update_goal": "flag.checkered"
        case let name where name.hasPrefix("calendar"): "calendar"
        case let name where name.hasPrefix("mail"): "envelope"
        case "simulator_build": "hammer"
        case let name where name.hasPrefix("simulator_"): "iphone"
        default: "wrench.and.screwdriver"
        }
    }

    /// Human titles for known tools ("Searched the web" + the query); others show their name and status.
    /// Computer use's reading tools: a stretch with only these "looked at" an app; any other "used" it.
    static let computerReads: Set<String> = ["computer_apps", "computer_see", "computer_find", "computer_wait"]

    /// While computer use works (docs/spec/23 §5, design option A): "Using Sketch · 12 steps…", counting this card's
    /// steps in that app. Nil when the running step isn't computer use's.
    static func usingApp(_ tools: [ToolItem], running: ToolItem) -> String? {
        guard running.tool.hasPrefix("computer_"), let app = running.args["app"]?.stringValue, !app.isEmpty else { return nil }
        let steps = tools.filter { $0.tool.hasPrefix("computer_") && $0.args["app"]?.stringValue == app }.count
        let verb = tools.contains { $0.args["app"]?.stringValue == app && $0.tool.hasPrefix("computer_") && !computerReads.contains($0.tool) } ? "Using" : "Looking at"
        return steps > 1 ? "\(verb) \(app) · \(steps) steps…" : "\(verb) \(app)…"
    }

    /// One step of computer use as a sentence: "Pressed b4", "Set n3 to “Header / Dark”", "Chose File › Export".
    static func computerStep(_ t: ToolItem) -> (String, String) {
        let running = t.status == .running
        let failed = t.status == .error
        let a = t.args
        let app = a["app"]?.stringValue ?? ""
        if ComputerUseText.isFreshLook(tool: t.tool, output: t.output) { return ("Looked again at", app) }
        func quoted(_ key: String) -> String {
            guard let v = a[key] else { return "" }
            let text: String
            switch v {
            case .string(let s): text = s
            case .number(let n): text = n == n.rounded() ? String(Int(n)) : String(n)
            case .bool(let b): text = b ? "on" : "off"
            default: text = ""
            }
            let short = text.count > 60 ? String(text.prefix(59)) + "…" : text
            return "“\(short)”"
        }
        switch t.tool {
        case "computer_apps": return (running ? "Listing apps" : "Listed apps", "")
        case "computer_see": return (running ? "Looking at" : failed ? "Couldn't see" : "Looked at", app)
        case "computer_find": return (running ? "Finding" : "Found", [quoted("text"), app.isEmpty ? "" : "in \(app)"].filter { !$0.isEmpty }.joined(separator: " "))
        case "computer_wait": return (running ? "Waiting for" : "Waited for", [quoted("for"), app.isEmpty ? "" : "in \(app)"].filter { !$0.isEmpty }.joined(separator: " "))
        case "computer_press": return (running ? "Pressing" : failed ? "Couldn't press" : "Pressed", a["ref"]?.stringValue ?? "")
        case "computer_set": return (running ? "Setting" : failed ? "Couldn't set" : "Set", "\(a["ref"]?.stringValue ?? "") to \(quoted("value"))")
        case "computer_select":
            let what = a["text"]?.stringValue.map { "“\($0.count > 40 ? String($0.prefix(39)) + "…" : $0)”" } ?? a["from"]?.numberValue.map { "lines \(Int($0))–\(Int(a["to"]?.numberValue ?? $0))" } ?? ""
            return (running ? "Selecting" : failed ? "Couldn't select" : "Selected", what)
        case "computer_menu": return (running ? "Choosing" : failed ? "Couldn't choose" : "Chose", a["path"]?.arrayValue?.compactMap(\.stringValue).joined(separator: " › ") ?? "")
        case "computer_type": return (running ? "Typing" : failed ? "Couldn't type" : "Typed", quoted("text"))
        case "computer_key": return (running ? "Pressing" : failed ? "Couldn't press" : "Pressed", a["keys"]?.stringValue ?? "")
        case "computer_scroll": return (running ? "Scrolling" : "Scrolled", app)
        case "computer_click": return (running ? "Clicking" : failed ? "Couldn't click" : "Clicked", app)
        case "computer_drag": return (running ? "Dragging" : failed ? "Couldn't drag" : "Dragged", app)
        case "computer_open": return (running ? "Opening" : failed ? "Couldn't open" : "Opened", app)
        default: return (running ? "Using" : "Used", app)
        }
    }

    static func toolTitle(_ t: ToolItem) -> (String, String) {
        if t.status == .pendingApproval || t.status == .denied {
            // Approval rows still identify the actual command, not just a model-written description.
            if t.tool == "bash" { return ("Run", t.args["command"]?.stringValue ?? "") }
            let (_, detail) = toolTitle(ToolItem(id: t.id, at: t.at, callId: t.callId, tool: t.tool, args: t.args, status: .done))
            let verb = ["bash": "Run", "edit": "Edit", "write": "Write", "read": "Read", "web_fetch": "Open", "web_search": "Search the web"][t.tool] ?? t.tool
            return (verb, detail)
        }
        let running = t.status == .running
        let failed = t.status == .error
        let path = t.args["path"]?.stringValue ?? ""
        switch t.tool {
        case "read":
            var range = ""
            if case .number(let offset)? = t.args["offset"] {
                range = ":\(Int(offset))"
                if case .number(let limit)? = t.args["limit"] { range += "–\(Int(offset + limit - 1))" }
            }
            return (running ? "Reading" : failed ? "Couldn't read" : "Read", path + range)
        case "edit":
            return (running ? "Editing" : failed ? "Edit failed" : "Edited", path)
        case "write":
            return (running ? "Writing" : failed ? "Write failed" : "Wrote", path)
        case "bash":
            return (activityLabel(t) ?? (running ? "Running a command" : failed ? "Command failed" : t.status == .interrupted ? "Command stopped" : "Ran a command"), "")
        case "grep":
            return (running ? "Searching" : "Searched", t.args["pattern"]?.stringValue ?? "")
        case "find":
            return (running ? "Finding files" : "Found files", t.args["pattern"]?.stringValue ?? path)
        case "ls":
            return (running ? "Listing" : "Listed", path.isEmpty ? "." : path)
        case "todo":
            return (running ? "Updating the checklist" : "Checklist", "")
        case "simulator_build":
            return (running ? "Building for the simulator" : failed ? "Build failed" : "Built for the simulator", t.args["scheme"]?.stringValue ?? "")
        case "simulator_boot":
            return (running ? "Starting the simulator" : failed ? "Couldn't start the simulator" : "Started the simulator", t.args["device"]?.stringValue ?? "")
        case "simulator_run":
            let app = t.args["bundle_id"]?.stringValue ?? t.args["app"]?.stringValue.map { ($0 as NSString).lastPathComponent } ?? ""
            return (running ? "Running in the simulator" : failed ? "Couldn't run in the simulator" : "Ran in the simulator", app)
        case "simulator_open_url":
            return (running ? "Opening in the simulator" : failed ? "Couldn't open in the simulator" : "Opened in the simulator", t.args["url"]?.stringValue ?? "")
        case "simulator_screenshot":
            return (running ? "Looking at the simulator" : failed ? "Couldn't see the simulator" : "Looked at the simulator", "")
        case "simulator_logs":
            return (running ? "Reading the simulator's log" : "Read the simulator's log", t.args["bundle_id"]?.stringValue ?? "")
        case "simulator_devices":
            return (running ? "Listing simulators" : "Listed simulators", "")
        case "task" where t.args["agent"]?.stringValue == "claude" || t.args["agent"]?.stringValue == "codex":
            let who = t.args["agent"]?.stringValue == "claude" ? "Claude Code" : "Codex"
            return (running ? "\(who) working" : who, t.args["description"]?.stringValue ?? "")
        case "task":
            return (running ? "Subagent working" : "Subagent", t.args["description"]?.stringValue ?? "")
        case "propose_plan":
            return (running ? "Proposed a plan" : "Plan", t.args["summary"]?.stringValue ?? "")
        case "show_visual":
            return (running ? "Drawing a visual" : failed ? "Visual not shown" : "Visual", t.args["title"]?.stringValue ?? "")
        case "make_image":
            return (running ? "Making an image" : failed ? "No image made" : "Made an image", t.args["prompt"]?.stringValue ?? "")
        case "present_files":
            let names = t.args["files"]?.arrayValue?.compactMap { $0["path"]?.stringValue.map { ($0 as NSString).lastPathComponent } }.joined(separator: ", ") ?? ""
            return (running ? "Handing over files" : failed ? "Files not found" : "Files for you", names)
        case "search_conversations":
            return (running ? "Searching your conversations" : "Searched your conversations", t.args["query"]?.stringValue ?? "")
        case "read_conversation":
            return (running ? "Reading a conversation" : failed ? "Couldn't read a conversation" : "Read a conversation", t.args["query"]?.stringValue ?? "")
        case "update_goal":
            let status = t.args["status"]?.stringValue
            return (status == "done" ? "Goal done" : status == "blocked" ? "Goal blocked" : "Goal", t.args["note"]?.stringValue ?? "")
        case "codemode":
            return (activityLabel(t) ?? (running ? "Running a script" : failed ? "Script failed" : t.status == .interrupted ? "Script stopped" : "Ran a script"), "")
        case "tool_search":
            return (running ? "Finding tools" : "Found tools", t.args["query"]?.stringValue ?? "")
        case let name where name.hasPrefix("computer_"):
            return computerStep(t)
        case let name where name.hasPrefix("mcp__"):
            let parts = name.components(separatedBy: "__")
            let server = parts.count > 1 ? readableToolName(parts[1]) : "Connected app"
            let tool = parts.dropFirst(2).joined(separator: "_")
            return (tool.isEmpty ? "Using a connected app" : readableToolName(tool), server)
        case "remember_about_me":
            let facts = t.args["add"]?.arrayValue?.compactMap(\.stringValue).joined(separator: ", ") ?? ""
            return (running ? "Saving to About me" : failed ? "Not saved to About me" : "Saved to About me", facts)
        case "ask_topic":
            return (running ? "Asking \(t.args["topic"]?.stringValue ?? "a topic")" : "Asked \(t.args["topic"]?.stringValue ?? "a topic")", t.args["question"]?.stringValue ?? "")
        // Projects without a folder, before docs/spec/18 CF4: their tools still show in old conversations.
        case "read_project_file":
            return (running ? "Reading a project file" : "Read a project file", t.args["name"]?.stringValue ?? "")
        case "remember_in_project":
            return (running ? "Saving to the project" : "Saved to the project", t.args["fact"]?.stringValue ?? "")
        case "rename_topic", "archive_topic", "merge_topics":
            return (failed ? "Suggested tidying" : "Tidied topics", t.args["topic"]?.stringValue ?? t.args["from"]?.stringValue ?? "")
        case "ask_user":
            return (running ? "Waiting for your answer" : "Asked you", t.args["question"]?.stringValue ?? "")
        case "calendar_events":
            return (running ? "Reading your calendar" : failed ? "Couldn't read your calendar" : "Read your calendar", t.args["query"]?.stringValue ?? "")
        case "calendar_free_time":
            return (running ? "Finding free time" : "Found free time", "")
        case "calendar_create_event":
            return (running ? "Creating an event" : failed ? "Didn't create the event" : "Created an event", t.args["title"]?.stringValue ?? "")
        case "calendar_update_event":
            return (running ? "Changing an event" : failed ? "Didn't change the event" : "Changed an event", t.args["title"]?.stringValue ?? "")
        case "calendar_delete_event":
            return (running ? "Deleting an event" : failed ? "Didn't delete the event" : "Deleted an event", "")
        case "mail_search":
            return (running ? "Searching your mail" : "Searched your mail", t.args["query"]?.stringValue ?? "")
        case "mail_read":
            return (running ? "Reading an email" : "Read an email", "")
        case "mail_draft":
            return (running ? "Writing a draft" : failed ? "Didn't save the draft" : "Wrote a draft", t.args["subject"]?.stringValue ?? "")
        case "mail_send":
            return (running ? "Sending an email" : failed ? "Didn't send the email" : "Sent an email", "")
        case "notify_user":
            return ("Notified you", t.args["message"]?.stringValue ?? "")
        case "web_search":
            let query = t.args["query"]?.stringValue ?? ""
            return (running ? "Searching the web" : t.status == .error ? "Web search failed" : "Searched the web", query)
        case "web_fetch":
            let url = t.args["url"]?.stringValue ?? ""
            let host = URL(string: url)?.host() ?? url
            return (running ? "Reading" : t.status == .error ? "Couldn't read" : "Read", host)
        default:
            return (readableToolName(t.tool), t.status == .running ? "running" : t.status.rawValue)
        }
    }

    /// Explicit activity metadata only: never guess a task from the first line of executable code.
    static func activityLabel(_ t: ToolItem) -> String? {
        var label: String?
        if t.tool == "bash" { label = t.args["description"]?.stringValue }
        if t.tool == "codemode" {
            let source = t.args["code"]?.stringValue ?? t.args["script"]?.stringValue ?? ""
            for line in source.split(separator: "\n", omittingEmptySubsequences: false) {
                let line = line.trimmingCharacters(in: .whitespacesAndNewlines)
                if line.isEmpty { continue }
                guard line.hasPrefix("//") else { break }
                if line.hasPrefix("// Task:") { label = String(line.dropFirst("// Task:".count)); break }
            }
        }
        guard let label else { return nil }
        let compact = label.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        guard !compact.isEmpty else { return nil }
        return compact.count > 100 ? String(compact.prefix(99)) + "…" : compact
    }

    static func readableToolName(_ name: String) -> String {
        let words = name.replacingOccurrences(of: "([a-z0-9])([A-Z])", with: "$1 $2", options: .regularExpression)
            .replacingOccurrences(of: "[_-]+", with: " ", options: .regularExpression)
            .split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        return words.isEmpty ? "Tool" : words.prefix(1).uppercased() + words.dropFirst()
    }

    // MARK: Footers (shown on hover)

    /// A capsule button: a dark fill for the primary action (its thin spaces are its padding), plain text otherwise.
    func pill(_ title: String, _ action: TranscriptAction, _ style: PillStyle) -> NSAttributedString {
        NSAttributedString(string: "\u{2009}\u{2009}\u{2009}\u{2009}\(title)\u{2009}\u{2009}\u{2009}\u{2009}", attributes: [
            .font: NSFont.systemFont(ofSize: 12, weight: .medium),
            .foregroundColor: style == .primary ? DS.invfg : DS.fg2,
            .link: action.url,
            .piopioPill: style.rawValue,
        ])
    }

    /// A button on an action card.
    struct CardButton {
        var title: String
        var action: TranscriptAction
        var help: String? = nil
    }

    /// A card that asks (docs/design/grey build-approval), one layout for all of them: an optional blue dot and the
    /// title, with what it is on the right; a few lines; then the other choices as text on the left and the main one
    /// as a dark button on the right. Without buttons (Quick Chat) it stops after the lines.
    func actionCard(dot: Bool = true, title: String, after: String? = nil, meta: String? = nil, lines: [(text: String, color: NSColor)] = [],
                    secondary: [CardButton] = [], primary: CardButton? = nil) -> NSAttributedString {
        // Tabs would catch the right tab stop that places the meta and the main button; a card is one paragraph.
        func flat(_ s: String) -> String { s.replacingOccurrences(of: "\t", with: " ").replacingOccurrences(of: "\n", with: " ") }
        let text = NSFont.systemFont(ofSize: 13)
        let m = NSMutableAttributedString()
        if dot { m.append(NSAttributedString(string: "●  ", attributes: [.font: NSFont.systemFont(ofSize: 7), .foregroundColor: DS.accent, .baselineOffset: 1.5])) }
        m.append(NSAttributedString(string: flat(title), attributes: [.font: NSFont.systemFont(ofSize: 13, weight: .semibold), .foregroundColor: DS.fg]))
        if let after { m.append(NSAttributedString(string: flat(after), attributes: [.font: text, .foregroundColor: DS.fg3])) }
        if let meta, !meta.isEmpty { m.append(NSAttributedString(string: "\t" + flat(meta), attributes: [.font: NSFont.systemFont(ofSize: 12), .foregroundColor: DS.fg3])) }
        for l in lines where !l.text.isEmpty {
            m.append(NSAttributedString(string: lineSeparator + flat(l.text), attributes: [.font: text, .foregroundColor: l.color]))
        }
        if primary != nil || !secondary.isEmpty {
            // Air above the buttons: an empty line is a whole line tall, so a taller invisible glyph lifts this line
            // instead (lines put their extra height above the text).
            m.append(NSAttributedString(string: lineSeparator + "\u{200B}", attributes: [.font: NSFont.systemFont(ofSize: 17)]))
            for (i, b) in secondary.enumerated() {
                if i > 0 { m.append(NSAttributedString(string: "    ", attributes: [.font: NSFont.systemFont(ofSize: 12.5)])) }
                var a: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 12.5, weight: .medium), .foregroundColor: DS.fg2, .link: b.action.url]
                if let help = b.help { a[.toolTip] = help }
                m.append(NSAttributedString(string: b.title, attributes: a))
            }
            if let primary {
                m.append(NSAttributedString(string: "\t", attributes: [.font: small]))
                let p = NSMutableAttributedString(attributedString: pill(primary.title, primary.action, .primary))
                if let help = primary.help { p.addAttribute(.toolTip, value: help, range: NSRange(location: 0, length: p.length)) }
                m.append(p)
            }
        }
        let out = NSMutableAttributedString(attributedString: card(m, .approval, lineHeight: 1.6))
        // One right tab for the meta and the main button, at the card's text inset (the pill is no wider than its run).
        out.addAttribute(.piopioRightTab, value: NSNumber(value: Double(CardLayoutFragment.padding + 2)), range: NSRange(location: 0, length: out.length))
        return out
    }

    /// Under your message, on hover (14b): Copy, Edit and, in Build, Rewind to here; a thread's versions switcher.
    func userFooter(_ u: UserItem) -> NSAttributedString {
        let actions = MessageActions(itemId: u.id, role: .user, text: u.text)
        actions.canEdit = versions || build
        actions.canRewind = build
        actions.branch = versions ? u.branch : nil
        actions.at = Self.date(u.at)
        return actionsLine(actions, spacing: 2)
    }

    /// Under an answer (14a): Copy, Retry, Fork from here; the model and cost on the right.
    func answerFooter(_ a: AssistantItem) -> NSAttributedString {
        guard !a.text.isEmpty else { return NSAttributedString() } // a step that only called tools
        let actions = MessageActions(itemId: a.id, role: .answer, text: a.text)
        actions.at = Self.date(a.at)
        actions.canRetry = (versions || build) && a.outbound == nil
        actions.canFork = (versions || build) && a.outbound == nil
        // The model's name beside the buttons; what it cost and the tokens only in its tooltip.
        actions.meta = a.model.map(Self.modelName) ?? ""
        var help: [String] = []
        if let model = a.model { help.append(model) }
        if let u = a.usage, u.costUsd > 0 { help.append(u.costUsd < 0.01 ? String(format: "$%.4f", u.costUsd) : String(format: "$%.2f", u.costUsd)) }
        if let u = a.usage { help.append("\(Int(u.inputTokens)) in · \(Int(u.outputTokens)) out · \(Int(u.cacheReadTokens)) cached tokens") }
        actions.metaHelp = help.joined(separator: "\n")
        return actionsLine(actions, spacing: 18)
    }

    /// An item's ISO time, with or without fractional seconds (nil when it has none).
    static func date(_ iso: String) -> Date? {
        ISODate.parse(iso)
    }

    /// "Today 8:00", "Yesterday 21:00", "Fri 8:00", "3 Nov 8:00".
    static func dayAndTime(_ date: Date, now: Date = .now) -> String {
        let cal = Calendar.current
        let time = date.formatted(date: .omitted, time: .shortened)
        if cal.isDate(date, inSameDayAs: now) { return "Today \(time)" }
        if let y = cal.date(byAdding: .day, value: -1, to: now), cal.isDate(date, inSameDayAs: y) { return "Yesterday \(time)" }
        if let days = cal.dateComponents([.day], from: date, to: now).day, days < 7 { return "\(date.formatted(.dateTime.weekday(.abbreviated))) \(time)" }
        return "\(date.formatted(.dateTime.day().month(.abbreviated))) \(time)"
    }

    /// "anthropic/claude-haiku-5.5" → "Haiku 5.5"; other ids lose only their provider.
    static func modelName(_ id: String) -> String {
        if let known = ModelNames.name(for: id) { return known }
        var name = id.split(separator: "/").last.map(String.init) ?? id
        if name.hasPrefix("claude-") {
            name = name.dropFirst(7).replacingOccurrences(of: "-", with: " ")
            return name.prefix(1).uppercased() + name.dropFirst()
        }
        return name
    }

    private func actionsLine(_ actions: MessageActions, spacing: CGFloat) -> NSAttributedString {
        let s = NSMutableAttributedString(attachment: ActionsAttachment(actions: actions))
        s.append(NSAttributedString(string: "\n"))
        let p = NSMutableParagraphStyle()
        p.paragraphSpacing = spacing
        p.paragraphSpacingBefore = 0
        s.addAttribute(.paragraphStyle, value: p, range: NSRange(location: 0, length: s.length))
        return s
    }

    func thinkingCard(_ card: DisclosureCard) -> NSAttributedString {
        attachmentParagraph(DisclosureAttachment(card: card))
    }

    // MARK: Markdown blocks

    func render(_ block: MarkdownBlock) -> NSAttributedString {
        switch block {
        case .heading(let level, let text):
            let size: CGFloat = level == 1 ? 19 : level == 2 ? 17 : 15
            return line(chips(Inline.ns(text, font: .systemFont(ofSize: size, weight: .semibold), color: DS.fg)), paragraph(spacing: 6, before: 8))
        case .paragraph(let text):
            // A single line break inside a paragraph stays a line break, not a new paragraph with its spacing.
            return line(chips(Inline.ns(text, font: body, color: DS.fg, lineBreaks: true)), paragraph(spacing: compact ? 10 : 12))
        case .quote(let text):
            let p = paragraph(spacing: 12, indent: 14)
            return card(Inline.ns(text, font: body, color: DS.fg2, lineBreaks: true), .quote, paragraphStyle: p)
        case .list(let items):
            let out = NSMutableAttributedString()
            for (i, item) in items.enumerated() {
                let marker = item.task.map { $0 ? "☑︎\t" : "☐\t" } ?? (item.ordered ? "\(item.number ?? i + 1).\t" : "•\t")
                let indent = CGFloat(item.indent) * 10 + 4
                let m = NSMutableAttributedString(string: marker, attributes: [.font: body, .foregroundColor: DS.fg3])
                m.append(chips(Inline.ns(item.text, font: body, color: DS.fg)))
                let p = paragraph(spacing: i == items.count - 1 ? 10 : 2, indent: indent, head: indent + 20)
                p.tabStops = [NSTextTab(textAlignment: .left, location: indent + 20)]
                out.append(line(m, p))
            }
            return out
        case .code(let language, let code, _):
            // A table drawn with spaces (a model's comparison in a code block) reads better as a table.
            if !compact, language == nil || ["text", "txt", "plaintext", "markdown", "md"].contains(language!.lowercased()), let table = TableContent.spaced(code) {
                return attachmentParagraph(TableAttachment(table: table))
            }
            // docs/design/code-blocks (A): a white card with a hairline, its header a thin strip (the card draws it):
            // what it is on the left, a quiet Copy on the right (a right tab the document fits to the column).
            let m = NSMutableAttributedString()
            let label: [NSAttributedString.Key: Any] = [.font: Self.codeHeaderFont, .foregroundColor: DS.fg3]
            m.append(NSAttributedString(string: (language ?? "") + "\t", attributes: label))
            m.append(NSAttributedString(string: TranscriptDocument.copyLabel, attributes: [.font: NSFont.systemFont(ofSize: 11.5, weight: .medium), .foregroundColor: DS.fg2, .link: TranscriptAction.copyText(code).url, .piopioPill: PillStyle.button.rawValue, .toolTip: "Copy code"]))
            m.append(NSAttributedString(string: lineSeparator, attributes: label))
            // The gap under the strip.
            m.append(NSAttributedString(string: lineSeparator, attributes: [.font: NSFont.systemFont(ofSize: 7)]))
            let start = m.length
            // Tabs show as spaces: the header's right tab stop would catch them.
            var shown = code.replacingOccurrences(of: "\t", with: "    ")
            if let language, Self.shellLanguages.contains(language.lowercased()) { shown = Self.alignedComments(shown) }
            let codeFont = NSFont.monospacedSystemFont(ofSize: 12.5, weight: .regular)
            m.append(NSAttributedString(string: shown.replacingOccurrences(of: "\n", with: lineSeparator), attributes: [.font: codeFont, .foregroundColor: DS.fg]))
            for (range, token) in Highlighter.tokens(shown) where NSMaxRange(range) + start <= m.length {
                m.addAttribute(.foregroundColor, value: Highlighter.color(token), range: NSRange(location: range.location + start, length: range.length))
            }
            let pad = CardLayoutFragment.padding
            // Less space above than other cards: the strip sits closer to its own text than the card's padding.
            let style = paragraph(spacing: 14 + pad, before: 6, indent: pad + 2, tail: -(pad + 2))
            let coded = NSMutableAttributedString(attributedString: card(m, .code, lineHeight: 1.5, paragraphStyle: style))
            coded.addAttribute(.piopioRightTab, value: NSNumber(value: Double(CardLayoutFragment.padding + 4)), range: NSRange(location: 0, length: coded.length))
            return coded
        case .table(let header, _, let rows):
            if compact {
                // Quick Chat's narrow panel keeps the plain, monospaced form.
                let widths = header.indices.map { c in ([header] + rows).map { $0.indices.contains(c) ? $0[c].count : 0 }.max() ?? 0 }
                func row(_ cells: [String]) -> String { cells.enumerated().map { $1.padding(toLength: widths[$0], withPad: " ", startingAt: 0) }.joined(separator: "   ") }
                let text = NSMutableAttributedString(string: row(header), attributes: [.font: NSFont.monospacedSystemFont(ofSize: 11, weight: .medium), .foregroundColor: DS.fg3])
                for r in rows { text.append(NSAttributedString(string: lineSeparator + row(r), attributes: [.font: mono, .foregroundColor: DS.fg])) }
                return card(text, .table, lineHeight: 1.35)
            }
            return attachmentParagraph(TableAttachment(table: TableContent(header: header, rows: rows)))
        case .rule:
            return line(NSAttributedString(string: " ", attributes: [.font: small, .strikethroughStyle: NSUnderlineStyle.single.rawValue, .strikethroughColor: DS.line]), paragraph())
        }
    }

    // MARK: Helpers

    /// A code card's header label; the card sizes its strip from it (`CardLayoutFragment`).
    nonisolated(unsafe) static let codeHeaderFont = NSFont.systemFont(ofSize: 11.5)
    /// Inline code: a step under the prose (0.86 of 14), so a line with a chip keeps the paragraph's height.
    nonisolated(unsafe) static let chipFont = NSFont.monospacedSystemFont(ofSize: 12, weight: .regular)
    static let shellLanguages: Set<String> = ["bash", "sh", "shell", "zsh", "fish", "console", "terminal", "shellscript"]

    /// A shell block's trailing `# comments` lined up in one column (models space them by eye). Only lines with code
    /// before the comment move; a comment inside quotes, or a line too long to line up, leaves the block as written.
    static func alignedComments(_ code: String) -> String {
        let lines = code.components(separatedBy: "\n")
        var split: [Int: (code: String, comment: String)] = [:]
        for (i, line) in lines.enumerated() {
            // The first " #" outside quotes.
            var from = line.startIndex
            while let hash = line.range(of: #"\s+#(\s|$)"#, options: .regularExpression, range: from..<line.endIndex) {
                let head = String(line[..<hash.lowerBound])
                if head.filter({ $0 == "\"" }).count.isMultiple(of: 2), head.filter({ $0 == "'" }).count.isMultiple(of: 2) {
                    if !head.trimmingCharacters(in: .whitespaces).isEmpty {
                        split[i] = (head, String(line[hash.lowerBound...]).trimmingCharacters(in: .whitespaces))
                    }
                    break
                }
                from = hash.upperBound
            }
        }
        guard split.count >= 2, let width = split.values.map(\.code.count).max(), width <= 56 else { return code }
        return lines.enumerated().map { i, line in
            guard let s = split[i] else { return line }
            return s.code.padding(toLength: width + 2, withPad: " ", startingAt: 0) + s.comment
        }.joined(separator: "\n")
    }

    /// Inline code that never breaks across lines ("--remove" split into "--" and "remove"): a no-break space for each
    /// space and a word joiner wherever a line could break around punctuation. `unglued` undoes it for copying.
    static func glued(_ s: String) -> String {
        var out = ""
        var previous: Character?
        for c in s {
            if let p = previous, !(p.isLetter || p.isNumber) || !(c.isLetter || c.isNumber) { out.append("\u{2060}") }
            out.append(c == " " ? "\u{00A0}" : c)
            previous = c
        }
        return out
    }

    static func unglued(_ s: String) -> String {
        s.replacingOccurrences(of: "\u{2060}", with: "").replacingOccurrences(of: "\u{00A0}", with: " ").replacingOccurrences(of: "\u{2009}", with: "")
    }

    /// Code spans become chips (chat v3, 14f), and paths inside the project show relative: "RESUMEN.md" instead of
    /// "/Users/…/smart-paste/RESUMEN.md", the full path in the tooltip; clicking shows the file in the inspector.
    private func chips(_ m: NSMutableAttributedString) -> NSMutableAttributedString {
        if compact { return m }
        let chipFont = Self.chipFont
        // A chip: its text glued so it never breaks, a thin space of the prose either side as its padding (the mono
        // font's thin space is a full cell wide), and a word joiner so the line can't break after the first one.
        let bodyFont = body
        func chip(_ shown: String, _ attrs: [NSAttributedString.Key: Any]) -> NSAttributedString {
            var edge = attrs
            edge[.font] = bodyFont
            let out = NSMutableAttributedString(string: "\u{2009}\u{2060}", attributes: edge)
            out.append(NSAttributedString(string: Self.glued(shown), attributes: attrs))
            out.append(NSAttributedString(string: "\u{2009}", attributes: edge))
            return out
        }
        // Code spans: the chip replaces the flat background.
        var spans: [NSRange] = []
        m.enumerateAttribute(.backgroundColor, in: NSRange(location: 0, length: m.length)) { value, range, _ in
            if value != nil { spans.append(range) }
        }
        for range in spans.reversed() {
            let text = (m.string as NSString).substring(with: range)
            // "src/app.ts:42" (or ":42:5"): the file, opened at that line.
            let (name, line) = Self.splitLine(text)
            let full = Self.absolute(name, root: root)
            var attrs: [NSAttributedString.Key: Any] = [.font: chipFont, .foregroundColor: DS.fg, .piopioPill: PillStyle.code.rawValue]
            if let full {
                attrs[.toolTip] = line.map { "\(full), line \($0)" } ?? full
                attrs[.link] = (line.map { TranscriptAction.openFile(path: full, line: $0) } ?? TranscriptAction.revealFile(path: full)).url
            }
            let shown = full.map { Self.relative($0, root: root) + (line.map { ":\($0)" } ?? "") } ?? text
            m.replaceCharacters(in: range, with: chip(shown, attrs))
        }
        // Bare absolute paths in the prose.
        guard let root, !root.isEmpty else { return m }
        let pattern = NSRegularExpression.escapedPattern(for: root) + #"(/[^\s`'"<>()\[\],;]*)?"#
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return m }
        for match in regex.matches(in: m.string, range: NSRange(location: 0, length: m.length)).reversed() {
            var range = match.range
            if m.attribute(.piopioPill, at: range.location, effectiveRange: nil) != nil { continue }
            var path = (m.string as NSString).substring(with: range)
            while let last = path.last, ".:!?".contains(last) { path.removeLast(); range.length -= 1 }
            m.replaceCharacters(in: range, with: chip(Self.relative(path, root: root), [
                .font: chipFont, .foregroundColor: DS.fg, .piopioPill: PillStyle.code.rawValue, .toolTip: path, .link: TranscriptAction.revealFile(path: path).url,
            ]))
        }
        return m
    }

    /// "path:42" or "path:42:5" → ("path", 42); anything else → (text, nil).
    static func splitLine(_ text: String) -> (String, Int?) {
        let parts = text.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count >= 2, parts.count <= 3, !parts[0].isEmpty, parts.dropFirst().allSatisfy({ !$0.isEmpty && $0.allSatisfy(\.isNumber) }),
              let line = Int(parts[1]), line > 0 else { return (text, nil) }
        return (String(parts[0]), line)
    }

    /// A code span that names something in the project: its absolute path (it may already be relative).
    static func absolute(_ text: String, root: String?) -> String? {
        guard let root, !root.isEmpty, !text.contains(" "), !text.contains("\n") else { return nil }
        if text == root || text.hasPrefix(root + "/") { return text }
        guard text.contains("/") || text.contains("."), !text.hasPrefix("/"), !text.hasPrefix("http"), !text.hasPrefix("-") else { return nil }
        let candidate = root + "/" + (text.hasPrefix("./") ? String(text.dropFirst(2)) : text)
        return FileManager.default.fileExists(atPath: candidate) ? candidate : nil
    }

    func paragraph(spacing: CGFloat = 10, before: CGFloat = 0, indent: CGFloat = 0, head: CGFloat? = nil, tail: CGFloat = 0) -> NSMutableParagraphStyle {
        let p = NSMutableParagraphStyle()
        p.paragraphSpacing = spacing
        p.paragraphSpacingBefore = before
        p.firstLineHeadIndent = indent
        p.headIndent = head ?? indent
        p.tailIndent = tail
        p.lineHeightMultiple = Self.lineHeight
        return p
    }

    func line(_ s: NSAttributedString, _ style: NSParagraphStyle) -> NSAttributedString {
        let m = NSMutableAttributedString(attributedString: s)
        m.append(NSAttributedString(string: "\n", attributes: [.font: s.length > 0 ? (s.attribute(.font, at: max(0, s.length - 1), effectiveRange: nil) as? NSFont ?? body) : body]))
        m.addAttribute(.paragraphStyle, value: style, range: NSRange(location: 0, length: m.length))
        return m
    }

    func attachmentParagraph(_ attachment: NSTextAttachment, spacing: CGFloat = 12) -> NSAttributedString {
        let s = NSMutableAttributedString(attachment: attachment)
        s.append(NSAttributedString(string: "\n"))
        let p = NSMutableParagraphStyle()
        p.paragraphSpacing = spacing
        p.paragraphSpacingBefore = 2
        s.addAttribute(.paragraphStyle, value: p, range: NSRange(location: 0, length: s.length))
        return s
    }

    /// One paragraph that `CardLayoutFragment` draws a background behind (full column width).
    func card(_ s: NSAttributedString, _ kind: CardStyle, lineHeight: CGFloat? = nil, paragraphStyle: NSMutableParagraphStyle? = nil) -> NSAttributedString {
        let pad = CardLayoutFragment.padding
        let p = paragraphStyle ?? paragraph(spacing: 14 + pad, before: pad + 2, indent: pad + 2, tail: -(pad + 2))
        if let lineHeight { p.lineHeightMultiple = lineHeight / 1.2 }
        let m = NSMutableAttributedString(attributedString: line(s, p))
        m.addAttribute(.piopioCard, value: kind.rawValue, range: NSRange(location: 0, length: m.length))
        return m
    }
}

/// What the app calls each model ("DeepSeek V4.1 Flash 1017" for "deepseek-v4.1-flash-1017"), so a message's footer names
/// it as the composer's chip does. The app fills it from the engine's catalog; unknown ids fall back to the id.
/// An agent's colour (docs/spec/21, design 1a): one of five hues, stable for its id. The app's avatars use the same.
public enum AgentPalette {
    /// The design's five hues (oklch 0.72 0.12 H, H = 70, 150, 190, 255, 300), as sRGB.
    public static let rgb: [(Double, Double, Double)] = [(0.86, 0.66, 0.38), (0.49, 0.78, 0.52), (0.36, 0.76, 0.76), (0.46, 0.66, 0.95), (0.72, 0.59, 0.93)]

    public static func index(_ id: String) -> Int {
        var h: UInt32 = 5381
        for b in id.utf8 { h = (h &* 33) ^ UInt32(b) }
        return Int(h % UInt32(rgb.count))
    }

    static func color(_ id: String) -> NSColor {
        let (r, g, b) = rgb[index(id)]
        return NSColor(srgbRed: r, green: g, blue: b, alpha: 1)
    }
}

public enum ModelNames {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var names: [String: String] = [:]

    /// `models`: (provider, id, name) from the catalog.
    public static func set(_ models: [(provider: String, id: String, name: String)]) {
        var table: [String: String] = [:]
        for m in models {
            for key in [m.id, "\(m.provider)/\(m.id)", m.id.split(separator: "/").last.map(String.init) ?? m.id] where table[key] == nil {
                table[key] = m.name
            }
        }
        lock.withLock { names = table }
    }

    static func name(for id: String) -> String? {
        lock.withLock { names[id] ?? id.split(separator: "/").last.flatMap { names[String($0)] } }
    }
}


extension String {
    /// "nothing new" → "Nothing new".
    var capitalizedFirstLetter: String { isEmpty ? self : prefix(1).uppercased() + dropFirst() }
}
