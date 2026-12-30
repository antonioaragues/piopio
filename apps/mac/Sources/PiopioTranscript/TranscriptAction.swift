import Foundation

/// Links a model, a page or a file may put in the transcript (markdown in answers and tables): web and mail addresses
/// only. Everything else is shown as plain text. `piopio-action:` is the transcript's own controls (Allow, Remember,
/// Reply, open an attachment…): one in an answer looked like a link and acted like a button on one click. And a
/// `file:` link to an app the agent wrote opened it outside every sandbox (security audit 2026-12-11, H-2). The real
/// controls are made by the renderer itself (`TranscriptAction.url`), never parsed from text.
public enum ContentLink {
    public static func allows(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased() else { return false }
        return scheme == "http" || scheme == "https" || scheme == "mailto"
    }

    /// `text` with every link it can't keep turned into plain text.
    public static func filtered(_ text: AttributedString) -> AttributedString {
        var out = text
        for run in out.runs where run.link != nil && !allows(run.link!) { out[run.range].link = nil }
        return out
    }
}

/// Something the user clicked in the transcript. Copy is handled by the document itself.
public enum TranscriptAction: Equatable, Sendable {
    case edit(itemId: String)
    case regenerate(itemId: String)
    case fork(itemId: String)
    case switchBranch(String)
    case openSettings
    /// Settings › Tools › Computer use (the receipt's Change, docs/spec/23 §5).
    case openComputerUse
    case chooseModel
    case showErrorDetail(itemId: String)
    case copy(itemId: String)
    case restoreCheckpoint(itemId: String)
    /// Opens another session (a subagent's).
    case openSession(String)
    /// Opens a background command's tab in the terminal drawer.
    case openProcess(String)
    /// Opens this conversation's changes, line by line (Review › All Changes).
    case reviewChanges
    /// Opens one of your conversations, a chat or a Build session (an earlier one a turn found, docs/spec/14 M4).
    case openConversation(String)
    /// A /learn card's choice (docs/spec/14 M5): save, later, dismiss, undo, edit, or review (the document's own).
    case learn(kind: String, callId: String)
    /// Opens a file of the session's folder in the viewer, at a line.
    case openFile(path: String, line: Int?)
    /// A path chip in an answer: shows the file in the inspector's Files tab.
    case revealFile(path: String)
    /// Answers an agent's approval request (06-agents §9).
    case decideApproval(approvalId: String, approve: Bool)
    /// Opens the approval in the Inbox, to edit what it does before approving.
    case editApproval(approvalId: String)
    /// Reverses a change a result card shows (06-agents §4.2).
    case undoChange(undoId: String)
    /// Opens the trace of messages between agents (06-agents §7 AA5).
    case openTrace(traceId: String)
    /// A connected app's change in a chat: allow it, and don't ask again for that action.
    case allowAlways(approvalId: String)
    /// Allows these approvals together (the same action waiting more than once, docs/design/approvals).
    case approveAll(approvalIds: [String])
    /// "Change it first…": the composer takes what to change, which answers the approval no, with those words.
    case reviseApproval(approvalId: String)
    /// Answers a plan from its card: approve as is, edit it first, or send it back with a note.
    case plan(callId: String, answer: PlanAnswer)
    /// Select and ask: the selected text goes to the composer as a quote, above what you're writing.
    case quote(text: String)
    /// A picture make_image made, into the composer to change it (docs/spec/44): attached, with "Change this image: ".
    case editImage(path: String)
    /// Remember this: a fact to save to memory (About me in chats, the agent's memory of the person in agents).
    case remember(text: String)
    /// Copies a code block.
    case copyText(String)
    /// Stopped · continue: asks the model to carry on.
    case continueAnswer
    /// A file you sent or an image a step read: the engine's copy, relative to the conversation's attachments folder
    /// (roadmap D8). `among` is the group it was opened from (a message's images, a turn's thumbnails), in order, so
    /// the viewer can step through them; empty when it stands alone.
    case openAttachment(stored: String, among: [String] = [])
    /// Answers a card by sending this text (an offer's "Do it here, one by one", docs/spec/21 D7).
    case reply(text: String)
    /// A visual (docs/spec/25) on its own, larger: the item that holds it.
    case openVisual(itemId: String)
    /// A visual's `piopio.prefill`: this text in the composer, for you to finish.
    case prefill(text: String)
    /// An app made in the conversation (docs/spec/35 §17): open its page, or pin it in the Library.
    case openApp(path: String)
    case pinApp(path: String)
    /// An offer's button on an older card: "agent" or "routine".
    case offer(kind: String, callId: String)
    /// An automation's card (docs/spec/27 §4): open it in Automations, or take it out again (Undo, where the card has
    /// no undo record of its own).
    case openAutomation(id: String)
    case removeAutomation(id: String)
    /// The card's Undo: its own undo record (an agent's) or removal; the card then reads "Undone … Redo".
    case undoAutomation(id: String, undoId: String?)
    /// Redo: the automation removed by Undo comes back as it was.
    case restoreAutomation(id: String)
    /// A factory's draft (docs/spec/56 §5.4): open its page, try one issue on it, or discard it (the card's Undo).
    case openFactory(id: String)
    case tryFactory(id: String)
    case discardFactory(id: String)
    public enum PlanAnswer: String, Sendable { case approve, edit, revise }

    static let scheme = "piopio-action"

    var url: URL {
        var c = URLComponents()
        c.scheme = Self.scheme
        switch self {
        case .edit(let id): c.host = "edit"; c.queryItems = [URLQueryItem(name: "item", value: id)]
        case .regenerate(let id): c.host = "regenerate"; c.queryItems = [URLQueryItem(name: "item", value: id)]
        case .fork(let id): c.host = "fork"; c.queryItems = [URLQueryItem(name: "item", value: id)]
        case .switchBranch(let b): c.host = "branch"; c.queryItems = [URLQueryItem(name: "to", value: b)]
        case .openSettings: c.host = "settings"
        case .openComputerUse: c.host = "computer-use"
        case .chooseModel: c.host = "model"
        case .showErrorDetail(let id): c.host = "error"; c.queryItems = [URLQueryItem(name: "item", value: id)]
        case .copy(let id): c.host = "copy"; c.queryItems = [URLQueryItem(name: "item", value: id)]
        case .restoreCheckpoint(let id): c.host = "restore"; c.queryItems = [URLQueryItem(name: "item", value: id)]
        case .openSession(let id): c.host = "session"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        case .openProcess(let id): c.host = "process"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        case .reviewChanges: c.host = "review-changes"
        case .openConversation(let id): c.host = "conversation"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        case .learn(let kind, let callId): c.host = "learn"; c.queryItems = [URLQueryItem(name: "kind", value: kind), URLQueryItem(name: "call", value: callId)]
        case .revealFile(let path): c.host = "reveal"; c.queryItems = [URLQueryItem(name: "path", value: path)]
        case .openFile(let path, let line): c.host = "file"; c.queryItems = [URLQueryItem(name: "path", value: path)] + (line.map { [URLQueryItem(name: "line", value: "\($0)")] } ?? [])
        case .decideApproval(let id, let approve): c.host = "approval"; c.queryItems = [URLQueryItem(name: "id", value: id), URLQueryItem(name: "approve", value: approve ? "1" : "0")]
        case .editApproval(let id): c.host = "edit-approval"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        case .undoChange(let id): c.host = "undo"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        case .openTrace(let id): c.host = "trace"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        case .allowAlways(let id): c.host = "allow-always"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        case .approveAll(let ids): c.host = "approve-all"; c.queryItems = [URLQueryItem(name: "ids", value: ids.joined(separator: ","))]
        case .reviseApproval(let id): c.host = "revise-approval"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        case .plan(let id, let answer): c.host = "plan"; c.queryItems = [URLQueryItem(name: "call", value: id), URLQueryItem(name: "answer", value: answer.rawValue)]
        case .quote(let text): c.host = "quote"; c.queryItems = [URLQueryItem(name: "text", value: text)]
        case .editImage(let path): c.host = "edit-image"; c.queryItems = [URLQueryItem(name: "path", value: path)]
        case .remember(let text): c.host = "remember"; c.queryItems = [URLQueryItem(name: "text", value: text)]
        case .copyText(let text): c.host = "copy-text"; c.queryItems = [URLQueryItem(name: "text", value: text)]
        case .continueAnswer: c.host = "continue-answer"
        case .openAttachment(let stored, let among): c.host = "attachment"; c.queryItems = [URLQueryItem(name: "stored", value: stored)] + among.map { URLQueryItem(name: "among", value: $0) }
        case .reply(let text): c.host = "reply"; c.queryItems = [URLQueryItem(name: "text", value: text)]
        case .openVisual(let id): c.host = "visual"; c.queryItems = [URLQueryItem(name: "item", value: id)]
        case .openApp(let path): c.host = "app"; c.queryItems = [URLQueryItem(name: "path", value: path)]
        case .pinApp(let path): c.host = "pin-app"; c.queryItems = [URLQueryItem(name: "path", value: path)]
        case .prefill(let text): c.host = "prefill"; c.queryItems = [URLQueryItem(name: "text", value: text)]
        case .offer(let kind, let id): c.host = "offer"; c.queryItems = [URLQueryItem(name: "kind", value: kind), URLQueryItem(name: "call", value: id)]
        case .openAutomation(let id): c.host = "automation"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        case .removeAutomation(let id): c.host = "remove-automation"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        case .undoAutomation(let id, let undoId): c.host = "undo-automation"; c.queryItems = [URLQueryItem(name: "id", value: id)] + (undoId.map { [URLQueryItem(name: "undo", value: $0)] } ?? [])
        case .restoreAutomation(let id): c.host = "restore-automation"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        case .openFactory(let id): c.host = "factory"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        case .tryFactory(let id): c.host = "try-factory"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        case .discardFactory(let id): c.host = "discard-factory"; c.queryItems = [URLQueryItem(name: "id", value: id)]
        }
        return c.url!
    }

    init?(url: URL) {
        guard let c = URLComponents(url: url, resolvingAgainstBaseURL: false), c.scheme == Self.scheme else { return nil }
        func q(_ name: String) -> String? { c.queryItems?.first { $0.name == name }?.value }
        switch c.host {
        case "edit": guard let id = q("item") else { return nil }; self = .edit(itemId: id)
        case "regenerate": guard let id = q("item") else { return nil }; self = .regenerate(itemId: id)
        case "fork": guard let id = q("item") else { return nil }; self = .fork(itemId: id)
        case "branch": guard let b = q("to") else { return nil }; self = .switchBranch(b)
        case "settings": self = .openSettings
        case "computer-use": self = .openComputerUse
        case "model": self = .chooseModel
        case "error": guard let id = q("item") else { return nil }; self = .showErrorDetail(itemId: id)
        case "copy": guard let id = q("item") else { return nil }; self = .copy(itemId: id)
        case "restore": guard let id = q("item") else { return nil }; self = .restoreCheckpoint(itemId: id)
        case "session": guard let id = q("id") else { return nil }; self = .openSession(id)
        case "process": guard let id = q("id") else { return nil }; self = .openProcess(id)
        case "review-changes": self = .reviewChanges
        case "conversation": guard let id = q("id") else { return nil }; self = .openConversation(id)
        case "learn": guard let kind = q("kind"), let call = q("call") else { return nil }; self = .learn(kind: kind, callId: call)
        case "file": guard let path = q("path") else { return nil }; self = .openFile(path: path, line: q("line").flatMap(Int.init))
        case "reveal": guard let path = q("path") else { return nil }; self = .revealFile(path: path)
        case "approval": guard let id = q("id") else { return nil }; self = .decideApproval(approvalId: id, approve: q("approve") == "1")
        case "edit-approval": guard let id = q("id") else { return nil }; self = .editApproval(approvalId: id)
        case "undo": guard let id = q("id") else { return nil }; self = .undoChange(undoId: id)
        case "trace": guard let id = q("id") else { return nil }; self = .openTrace(traceId: id)
        case "allow-always": guard let id = q("id") else { return nil }; self = .allowAlways(approvalId: id)
        case "approve-all": guard let ids = q("ids") else { return nil }; self = .approveAll(approvalIds: ids.split(separator: ",").map(String.init))
        case "revise-approval": guard let id = q("id") else { return nil }; self = .reviseApproval(approvalId: id)
        case "plan": guard let id = q("call"), let answer = q("answer").flatMap(PlanAnswer.init(rawValue:)) else { return nil }; self = .plan(callId: id, answer: answer)
        case "quote": guard let text = q("text") else { return nil }; self = .quote(text: text)
        case "edit-image": guard let path = q("path") else { return nil }; self = .editImage(path: path)
        case "remember": guard let text = q("text") else { return nil }; self = .remember(text: text)
        case "copy-text": guard let text = q("text") else { return nil }; self = .copyText(text)
        case "continue-answer": self = .continueAnswer
        case "attachment": guard let stored = q("stored") else { return nil }; self = .openAttachment(stored: stored, among: c.queryItems?.filter { $0.name == "among" }.compactMap(\.value) ?? [])
        case "reply": guard let text = q("text") else { return nil }; self = .reply(text: text)
        case "visual": guard let id = q("item") else { return nil }; self = .openVisual(itemId: id)
        case "app": guard let path = q("path") else { return nil }; self = .openApp(path: path)
        case "pin-app": guard let path = q("path") else { return nil }; self = .pinApp(path: path)
        case "prefill": guard let text = q("text") else { return nil }; self = .prefill(text: text)
        case "offer": guard let kind = q("kind"), let id = q("call") else { return nil }; self = .offer(kind: kind, callId: id)
        case "automation": guard let id = q("id") else { return nil }; self = .openAutomation(id: id)
        case "remove-automation": guard let id = q("id") else { return nil }; self = .removeAutomation(id: id)
        case "undo-automation": guard let id = q("id") else { return nil }; self = .undoAutomation(id: id, undoId: q("undo"))
        case "restore-automation": guard let id = q("id") else { return nil }; self = .restoreAutomation(id: id)
        case "factory": guard let id = q("id") else { return nil }; self = .openFactory(id: id)
        case "try-factory": guard let id = q("id") else { return nil }; self = .tryFactory(id: id)
        case "discard-factory": guard let id = q("id") else { return nil }; self = .discardFactory(id: id)
        default: return nil
        }
    }
}
