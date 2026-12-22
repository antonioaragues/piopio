import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// Continue in Your Cloud (docs/spec/55 §4.4): a chat or Build session goes on in your cloud with this Mac off. Its menu
// item, the sheet that says what goes before anything moves, and the strip in the conversation while it's on its way.

struct CloudMoveQuestion: Identifiable, Equatable {
    let ref: ContainerRef
    let title: String
    var id: String { ref.id }
}

/// Continue in Your Cloud…, or Bring Back to This Mac, in a conversation's menus. With no cloud, it opens where you set
/// one up.
struct CloudMoveButton: View {
    let engine: EngineController
    let summary: SessionSummary

    var body: some View {
        if summary.location == .cloud {
            Button("Bring Back to This Mac") { Self.bringBack(engine, summary) }
                .help("It comes back with what it did there.")
        } else if summary.temporary == nil, summary.app == nil, summary.parent == nil, summary.helper == nil {
            Button(engine.cloudIsServer ? "Continue on Your Server…" : "Continue in Your Cloud…") {
                Task {
                    if engine.cloud == nil { await engine.loadCloud() }
                    if engine.cloudConnected { engine.cloudMoveQuestion = CloudMoveQuestion(ref: summary.ref, title: summary.title) } else { openSettings(.cloud) }
                }
            }
            .disabled(summary.move?.state == .waiting || summary.move?.state == .moving)
            .help(engine.cloudConnected ? "It goes on there with your Mac off. You see what goes before anything moves." : "It goes on there with your Mac off. Set up your cloud first, in Settings.")
        }
    }

    static func bringBack(_ engine: EngineController, _ summary: SessionSummary, pushCommitted: Bool = false) {
        Task {
            do { try await engine.moveToMac(summary.ref, pushCommitted: pushCommitted) } catch {
                let problem = error as? EngineError
                let alert = NSAlert()
                alert.messageText = "“\(summary.title)” didn't come back"
                alert.informativeText = problem?.message ?? error.localizedDescription
                if problem?.code == "SECRETS" {
                    alert.addButton(withTitle: "Cancel")
                    alert.addButton(withTitle: "Push and Bring Back")
                    if alert.runModal() == .alertSecondButtonReturn { bringBack(engine, summary, pushCommitted: true) }
                } else { alert.runModal() }
            }
        }
    }
}

/// The sheet, over the main window whichever conversation asked.
struct CloudMoveHost: ViewModifier {
    @Bindable var engine: EngineController

    func body(content: Content) -> some View {
        content
            .task(id: engine.status) { if engine.status == .ready, engine.cloud == nil { await engine.loadCloud() } }
            .sheet(item: $engine.cloudMoveQuestion) { CloudMoveSheet(engine: engine, question: $0) }
            .task {
                // PIOPIO_DEMO_CLOUD_MOVE=build|busy|chat (captures): the sheet, with a made-up review and no cloud.
                guard CloudMoveDemo.review != nil else { return }
                try? await Task.sleep(for: .seconds(2))
                engine.cloudMoveQuestion = CloudMoveQuestion(ref: ContainerRef(kind: .build, id: "ses_demo"), title: "Faster search")
            }
    }
}

struct CloudMoveSheet: View {
    let engine: EngineController
    let question: CloudMoveQuestion
    @Environment(\.dismiss) private var dismiss
    @State private var review: SessionMoveReview?
    @State private var error: String?
    @State private var next = ""
    @State private var agreed = false
    @State private var showFiles = false
    @State private var moving = false
    @State private var hidden = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Continue “\(question.title)” \(place)").font(.system(size: 15, weight: .semibold)).lineLimit(2)
                Text("It goes on there with your Mac off. You keep it in the same place in Piopio, and can bring it back anytime.")
                    .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            if let review {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(review.checks.filter { $0.status == .ready }, id: \.self) { MoveCheckRow(engine: engine, check: $0) }
                    if let git = review.git { work(git) }
                }
                let attention = review.checks.filter { $0.status != .ready }
                if !attention.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Good to know").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2)
                        ForEach(attention, id: \.self) { MoveCheckRow(engine: engine, check: $0) }
                    }
                }
                if let git = review.git, !git.committed.isEmpty { committed(git) }
                VStack(alignment: .leading, spacing: 6) {
                    Text("What should it do next?").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2)
                    TextField("", text: $next, prompt: Text("Optional: it starts on this as soon as it's there").foregroundStyle(Color.dsFg3), axis: .vertical)
                        .textFieldStyle(.plain).font(.system(size: 13)).lineLimit(2...5)
                        .padding(.horizontal, 10).padding(.vertical, 8)
                        .background(Color.dsChip, in: RoundedRectangle(cornerRadius: DS.Radius.row))
                        .accessibilityLabel("What should it do next?")
                        .disabled(moving)
                }
            } else if error == nil {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text("Checking what goes…").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                }
            }
            if let error {
                Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            }
            HStack(spacing: 8) {
                if moving {
                    ProgressView().controlSize(.small)
                    Text("Moving…").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                }
                Spacer()
                Button(moving ? "Hide" : "Cancel") { hidden = true; dismiss() }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button(review?.busy == true ? "Move When It Finishes" : "Continue There", action: move)
                    .buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
                    .disabled(!canMove)
            }
        }
        .padding(20)
        .frame(width: 480)
        .task { await load() }
    }

    private var place: String { engine.cloudIsServer ? "on your server" : "in your cloud" }

    private var canMove: Bool {
        guard let review, !moving else { return false }
        return review.git?.committed.isEmpty != false || agreed
    }

    /// Where its work is pushed, and the files: opened, their names.
    private func work(_ git: SessionMoveReview.Git) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: "checkmark").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 14)
                Text("Its work, pushed to **\(git.branch)** in \(git.repo)\(git.visibility == .public ? " (public: anyone can read it)" : git.visibility == .private ? " (private)" : "")")
                    .font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 8)
                if git.count > 0 {
                    Button(showFiles ? "Hide Files" : git.count == 1 ? "1 File" : "\(git.count) Files") { showFiles.toggle() }
                        .buttonStyle(PillStyle(compact: true))
                        .help("Changes you haven't committed yet; its commits go too")
                }
            }
            if showFiles { names(git.files, more: git.count - git.files.count) }
            if !git.kept.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: "lock").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Color.dsFg2).frame(width: 14)
                    Text(git.kept.count == 1 ? "This stays on your Mac, since it looks like a secret:" : "These stay on your Mac, since they look like secrets:").font(.system(size: 12.5))
                }
                names(git.kept, more: 0)
            }
        }
    }

    private func committed(_ git: SessionMoveReview.Git) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: "exclamationmark.triangle").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Color.dsWarn).frame(width: 14)
                Text(git.committed.count == 1 ? "This looks like a secret, and it's in a commit that GitHub doesn't have yet:" : "These look like secrets, and they're in commits that GitHub doesn't have yet:")
                    .font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
            }
            names(git.committed, more: 0)
            Toggle("Push \(git.committed.count == 1 ? "it" : "them") to \(git.repo) anyway", isOn: $agreed)
                .toggleStyle(.checkbox).font(.system(size: 12.5)).padding(.leading, 22).disabled(moving)
        }
    }

    private func names(_ files: [String], more: Int) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 2) {
                ForEach(files, id: \.self) { Text($0).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color.dsFg2).lineLimit(1).truncationMode(.middle).help($0) }
                if more > 0 { Text("and \(more) more").font(.system(size: 11.5)).foregroundStyle(Color.dsFg3) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .frame(height: min(CGFloat(files.count + (more > 0 ? 1 : 0)) * 17, 120))
        .padding(.leading, 22)
    }

    private func load() async {
        if let demo = CloudMoveDemo.review { review = demo; showFiles = true; return }
        do { review = try await engine.sessionMoveReview(question.ref) } catch {
            self.error = (error as? EngineError)?.message ?? error.localizedDescription
        }
    }

    private func move() {
        guard canMove, let review else { return }
        moving = true
        error = nil
        let text = next.trimmingCharacters(in: .whitespacesAndNewlines)
        Task {
            do {
                // It may have started answering since: then it waits too, as the strip says.
                try await engine.moveToCloud(question.ref, next: text.isEmpty ? nil : text, whenIdle: true, pushSecrets: agreed ? review.git?.committed ?? [] : [])
                moving = false
                if !hidden { dismiss() }
            } catch {
                moving = false
                let problem = (error as? EngineError)?.message ?? error.localizedDescription
                guard hidden else {
                    // What it would push may have changed since: read again, so you agree to what's there now.
                    if (error as? EngineError)?.code == "SECRETS" { agreed = false; await load() }
                    self.error = problem
                    return
                }
                let alert = NSAlert()
                alert.messageText = "“\(question.title)” didn't move"
                alert.informativeText = problem
                alert.runModal()
            }
        }
    }
}

/// In the conversation: it waits to move, it's moving, or it couldn't, with why and what wasn't sent.
struct CloudMoveStrip: View {
    let engine: EngineController
    let summary: SessionSummary
    let move: CloudMove

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            if move.state == .moving { ProgressView().controlSize(.mini) } else {
                Image(systemName: move.state == .failed ? "exclamationmark.triangle" : "cloud").font(.system(size: 11.5)).foregroundStyle(move.state == .failed ? Color.dsWarn : Color.dsFg2)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(text).foregroundStyle(Color.dsFg)
                if let next = move.next { Text(move.state == .failed ? "Not sent: \(next)" : "Then: \(next)").foregroundStyle(Color.dsFg2).lineLimit(2).textSelection(.enabled) }
            }
            .font(.system(size: 12)).fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            switch move.state {
            case .waiting: Button("Don't Move") { Task { await engine.cancelMove(summary.ref) } }.buttonStyle(PillStyle(compact: true))
            case .failed:
                if let next = move.next {
                    Button("Copy Message") {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(next, forType: .string)
                    }
                    .buttonStyle(PillStyle(compact: true))
                }
                Button("Dismiss") { Task { await engine.cancelMove(summary.ref) } }.buttonStyle(PillStyle(compact: true))
            case .moving: EmptyView()
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 8)
        .background(Color.dsChip.opacity(0.5))
    }

    private var text: String {
        let place = engine.cloudIsServer ? "your server" : "your cloud"
        return switch move.state {
        case .waiting: "Moves to \(place) when it finishes"
        case .moving: "Moving to \(place)…"
        case .failed: move.problem ?? "It didn't move."
        }
    }
}

@MainActor enum CloudMoveDemo {
    static let review: SessionMoveReview? = {
        guard DebugAutomation.enabled, let kind = ProcessInfo.processInfo.environment["PIOPIO_DEMO_CLOUD_MOVE"] else { return nil }
        let ready = [MoveCheck(status: .ready, text: "The whole conversation"), MoveCheck(status: .ready, text: "Its model, acme/big-model")]
        let mac = MoveCheck(status: .limited, text: "This Mac's apps, its MCP servers and its files aren't there.")
        guard kind != "chat" else { return SessionMoveReview(busy: false, checks: ready + [mac]) }
        return SessionMoveReview(busy: kind == "busy", checks: ready + [MoveCheck(status: .limited, text: "Files Git ignores, like node_modules, don't go. Its copy of the project on this Mac goes to the Trash."), mac],
                                 git: .init(repo: "acme/widgets", visibility: .public, branch: "feature/search", files: ["src/search/index.ts", "src/search/rank.ts", "test/search.test.ts"], count: 3, kept: [".env.local"], committed: kind == "busy" ? ["certs/dev.pem"] : []))
    }()
}
