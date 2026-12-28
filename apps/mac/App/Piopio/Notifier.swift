import AppKit
import PiopioKit
import UserNotifications

/// Notifies when an answer finishes or fails while you're elsewhere; clicking opens the thread.
@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifier()
    private var authorized: Bool?

    static var enabled: Bool {
        UserDefaults.standard.object(forKey: "notifyAnswers") as? Bool ?? true
    }

    /// The engine, to answer approvals from a notification's buttons.
    weak var engine: EngineController?

    func setUp() {
        UNUserNotificationCenter.current().delegate = self
        let approve = UNNotificationAction(identifier: "approve", title: "Approve")
        let deny = UNNotificationAction(identifier: "deny", title: "Deny", options: [.destructive])
        categories = [UNNotificationCategory(identifier: "approval", actions: [approve, deny], intentIdentifiers: [])]
        UNUserNotificationCenter.current().setNotificationCategories(categories)
    }

    /// The notification categories registered: the approval's, and one per set of a decision's answers.
    private var categories: Set<UNNotificationCategory> = []

    /// What waits for you (docs/spec/57 PP8): one notification per new decision, withdrawn once it's answered or gone.
    /// Its answers are buttons only when its whole content fits in the notification and none needs your words;
    /// otherwise clicking opens it, to be read in full.
    func decisions(added: [Decision], gone: [String]) {
        if !gone.isEmpty {
            UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: gone)
            UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: gone)
        }
        let added = added.filter { !$0.isLookBack }
        guard !added.isEmpty else { return }
        Task {
            if authorized == nil {
                authorized = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
            }
            guard authorized == true else { return }
            for d in added {
                let content = UNMutableNotificationContent()
                content.title = d.title
                content.subtitle = d.source.title
                content.body = d.fitsNotification ? d.content.body : d.line
                content.sound = .default
                content.threadIdentifier = "decisions"
                // An email or an event that doesn't fit whole offers Review, never a yes (docs/spec/59 WC3).
                let quick = d.fitsNotification ? d.quickAnswers : []
                let review = d.isReviewed && !d.fitsNotification
                if !quick.isEmpty || review {
                    // The labels are in the id: Allow and Send are both "allow", and a category's buttons are fixed.
                    let id = review ? "decision:review" : "decision:" + quick.map { "\($0.id)=\($0.label)" }.joined(separator: ",")
                    if !categories.contains(where: { $0.identifier == id }) {
                        let actions = review
                            ? [UNNotificationAction(identifier: Decision.reviewAction, title: "Review", options: [.foreground])]
                            : quick.map { UNNotificationAction(identifier: $0.id, title: $0.label, options: $0.role == .deny ? [.destructive] : []) }
                        categories.insert(UNNotificationCategory(identifier: id, actions: actions, intentIdentifiers: []))
                        UNUserNotificationCenter.current().setNotificationCategories(categories)
                    }
                    content.categoryIdentifier = id
                }
                content.userInfo = ["decision": d.id, "hash": d.hash, "opens": d.opens(engine)?.raw ?? SidebarItem.home.raw, "review": d.isReviewed]
                try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: d.id, content: content, trigger: nil))
            }
        }
    }

    func answer(ref: ContainerRef, title: String, body: String, failed: Bool, sound: Bool = false) {
        let threadId = ref.id
        guard Self.enabled else { return }
        Task {
            if authorized == nil {
                authorized = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
            }
            guard authorized == true else { return }
            let content = UNMutableNotificationContent()
            content.title = failed ? "\(title): failed" : title
            content.body = body
            content.sound = failed || sound ? .default : nil
            content.threadIdentifier = threadId
            content.userInfo = ["threadId": threadId, "kind": ref.kind.rawValue]
            try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
        }
    }

    /// Piopio's monthly budget (docs/spec/34 OV3): once at 80%, once at 100%. Clicking opens Overview.
    func budget(_ text: String) {
        Task {
            if authorized == nil {
                authorized = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
            }
            guard authorized == true else { return }
            let content = UNMutableNotificationContent()
            content.title = "Piopio's budget"
            content.body = text
            content.userInfo = ["budget": true]
            try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil))
        }
    }

    /// Still waiting for you after `days` days (a factory job's reminder, docs/spec/56 SF22): the decision's notification
    /// again, replacing the first one, saying how long and when it ends by itself. Clicking opens it.
    func reminder(_ decisions: [Decision], days: Int) {
        Task {
            if authorized == nil {
                authorized = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false
            }
            guard authorized == true else { return }
            for d in decisions {
                let content = UNMutableNotificationContent()
                content.title = "Still waiting · \(d.title)"
                content.subtitle = d.source.title
                content.body = "It has waited \(days) days for you. \(FactoryWords.cancelNote(since: d.at))"
                content.sound = .default
                content.threadIdentifier = "decisions"
                content.userInfo = ["decision": d.id, "hash": d.hash, "opens": d.opens(engine)?.raw ?? SidebarItem.home.raw]
                try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: d.id, content: content, trigger: nil))
            }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        let info = response.notification.request.content.userInfo
        if info["budget"] as? Bool == true {
            await MainActor.run {
                WindowOpener.shared.showMain()
                NotificationCenter.default.post(name: .selectItem, object: SidebarItem.overview(nil).raw)
            }
            return
        }
        if let decisionId = info["decision"] as? String {
            let action = response.actionIdentifier
            let opens = info["opens"] as? String
            let hash = info["hash"] as? String
            let review = info["review"] as? Bool == true
            await MainActor.run {
                // An answer button: for the decision as it was shown (its hash); if it changed, it opens instead.
                if action != UNNotificationDefaultActionIdentifier, action != UNNotificationDismissActionIdentifier, action != Decision.reviewAction,
                   let engine = Notifier.shared.engine, let d = engine.decisions.first(where: { $0.id == decisionId }), d.hash == hash {
                    Task { _ = try? await engine.answerDecision(d, answer: action) }
                } else if action != UNNotificationDismissActionIdentifier {
                    WindowOpener.shared.showMain()
                    // What's reviewed opens on Home, its row open; the rest, where it happens.
                    if review { NotificationCenter.default.post(name: .openInbox, object: "decision:\(decisionId)") }
                    else if let opens { NotificationCenter.default.post(name: .selectItem, object: opens) }
                }
            }
            return
        }
        if let agentId = info["agentId"] as? String, let approvalId = info["approvalId"] as? String {
            let action = response.actionIdentifier
            await MainActor.run {
                if action == "approve" || action == "deny" {
                    Task { try? await Notifier.shared.engine?.decide(ContainerRef(kind: .agent, id: agentId), approvalId: approvalId, approve: action == "approve") }
                } else {
                    WindowOpener.shared.showMain()
                    NotificationCenter.default.post(name: .openInbox, object: approvalId)
                }
            }
            return
        }
        let threadId = info["threadId"] as? String
        let build = info["kind"] as? String == "build"
        await MainActor.run {
            WindowOpener.shared.showMain()
            if let threadId { NotificationCenter.default.post(name: build ? .selectBuildSession : .selectThread, object: threadId) }
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner] // only posted when you're not looking at that thread
    }
}
