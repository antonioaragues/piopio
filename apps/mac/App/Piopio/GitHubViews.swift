import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

// GitHub in the app (docs/spec/05-build G4–G8): Create PR from a conversation or the Board, the pull request above
// the composer with its checks and comments (Fix CI, Address comments), Settings › Connectors › GitHub, and Clone.

extension Notification.Name {
    /// Opens the Create PR sheet for a conversation (object: its id).
    static let createPullRequest = Notification.Name("piopio.createPullRequest")
}

/// Create PR (G6): a title and body drafted from the conversation and its diff, the base branch, draft or ready.
struct CreatePRSheet: View {
    let engine: EngineController
    let ref: ContainerRef
    let done: () -> Void
    @State private var title = ""
    @State private var prBody = ""
    @State private var base = ""
    @State private var head = ""
    @State private var draft = false
    @State private var loading = true
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Create pull request").font(.system(size: 15, weight: .semibold))
            if loading {
                HStack(spacing: 8) { ProgressView().controlSize(.small); Text("Writing a draft from the conversation and its diff…").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2) }
            } else {
                HStack(spacing: 6) {
                    Text(head).font(.system(size: 12.5, design: .monospaced))
                    Image(systemName: "arrow.right").font(.system(size: 10)).foregroundStyle(Color.dsFg3)
                    TextField("Base", text: $base).textFieldStyle(.roundedBorder).font(.system(size: 12.5, design: .monospaced)).frame(width: 140)
                }
                .foregroundStyle(Color.dsFg2)
                TextField("Title", text: $title).textFieldStyle(.roundedBorder)
                TextEditor(text: $prBody).font(.system(size: 13)).scrollContentBackground(.hidden).padding(6).frame(height: 180)
                    .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 8)).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color.dsLine, lineWidth: 0.5))
                Toggle("Open as a draft", isOn: $draft).toggleStyle(.checkbox)
                Text("The branch is pushed to GitHub first. Only what's committed goes in.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
            HStack {
                Spacer()
                Button("Cancel", action: done).keyboardShortcut(.cancelAction)
                Button("Create pull request", action: create).keyboardShortcut(.defaultAction)
                    .disabled(loading || busy || title.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(20)
        .frame(width: 540)
        .task {
            do {
                let d = try await engine.prDraft(ref)
                title = d.title; prBody = d.body; base = d.base; head = d.head
            } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
            loading = false
        }
    }

    private func create() {
        busy = true
        Task {
            defer { busy = false }
            do {
                try await engine.createPR(ref, title: title, body: prBody, base: base, draft: draft)
                done()
            } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}

/// A conversation's pull request (G7), above its composer: its state and checks, comments, and the two hand-offs to
/// the conversation, Fix CI (G8) and Address comments.
struct PullRequestBlock: View {
    let engine: EngineController
    let summary: SessionSummary
    @State private var status: PrStatus?
    @State private var open = false
    @State private var error: String?

    var body: some View {
        if let pr = summary.pr {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    Button { withAnimation(.easeOut(duration: 0.15)) { open.toggle() } } label: {
                        HStack(spacing: 8) {
                            Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(Color.dsFg3).rotationEffect(.degrees(open ? 90 : 0))
                            Image(systemName: "arrow.triangle.pull").font(.system(size: 12)).foregroundStyle(Self.color(pr.state.rawValue, pr.checks?.rawValue))
                            Text("#\(pr.number)").font(.system(size: 12.5, weight: .semibold))
                            Text(pr.title).font(.system(size: 12.5)).lineLimit(1)
                            Text(line(pr)).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    Spacer(minLength: 8)
                    if pr.state == .open, pr.checks == .failing { Button("Fix CI") { address(.ci) }.buttonStyle(PillStyle(kind: .primary, compact: true)) }
                    if pr.state == .open, humanComments > 0 { Button("Address comments") { address(.comments) }.buttonStyle(PillStyle(compact: true)) }
                    Button { if let url = URL(string: pr.url), ContentLink.allows(url) { NSWorkspace.shared.open(url) } } label: { Image(systemName: "arrow.up.right.square") }
                        .buttonStyle(.plain).foregroundStyle(Color.dsFg2).help("Open on GitHub")
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
                if open, let status { details(status) }
                if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).padding(.horizontal, 12).padding(.bottom, 8) }
            }
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
            .frame(maxWidth: DS.column)
            // While it's in view: now, then every minute (the engine polls every two for the conversation's sake).
            .task(id: "\(pr.number)\(pr.state.rawValue)\(pr.checks?.rawValue ?? "")") {
                while !Task.isCancelled {
                    status = try? await engine.pullRequest(summary.ref)
                    try? await Task.sleep(for: .seconds(60))
                }
            }
        }
    }

    private var humanComments: Int { status?.comments.filter { !$0.bot }.count ?? 0 }

    private func line(_ pr: SessionSummary.PR) -> String {
        var parts = [pr.state == .open ? "open into \(pr.base)" : pr.state.rawValue]
        switch pr.checks {
        case .failing: parts.append("checks failing")
        case .pending: parts.append("checks running")
        case .passing: parts.append("checks passed")
        default: break
        }
        if humanComments > 0 { parts.append("\(humanComments) comment\(humanComments == 1 ? "" : "s")") }
        return parts.joined(separator: " · ")
    }

    private func details(_ s: PrStatus) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(s.checks, id: \.name) { c in
                HStack(spacing: 8) {
                    Circle().fill(c.status != .completed ? Color.accentColor : ["success", "neutral", "skipped"].contains(c.conclusion ?? "") ? Color.dsGreen : Color.dsRed).frame(width: 7, height: 7)
                    Text(c.name).font(.system(size: 12.5))
                    Text(c.status == .completed ? (c.conclusion ?? "done") : "running").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    Spacer()
                    if let url = c.url.flatMap(URL.init(string:)), ContentLink.allows(url) { Button("Details") { NSWorkspace.shared.open(url) }.buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                }
            }
            ForEach(s.comments.filter { !$0.bot }) { c in
                VStack(alignment: .leading, spacing: 2) {
                    Text([c.author, c.path.map { p in c.line.map { "\(p):\($0)" } ?? p }].compactMap { $0 }.joined(separator: " · ")).font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                    Text(c.body).font(.system(size: 12.5)).foregroundStyle(Color.dsFg).lineLimit(4).fixedSize(horizontal: false, vertical: true)
                }
            }
            if s.checks.isEmpty && s.comments.isEmpty { Text("No checks or comments yet.").font(.system(size: 12)).foregroundStyle(Color.dsFg3) }
        }
        .padding(.horizontal, 12).padding(.bottom, 10)
    }

    private func address(_ what: AddressPrParams.What) {
        Task {
            do { try await engine.addressPR(summary.ref, what); error = nil } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }

    static func color(_ state: String, _ checks: String?) -> Color {
        if state == "merged" { return Color.purple }
        if state == "closed" { return Color.dsFg3 }
        return checks == "failing" ? Color.dsRed : checks == "passing" ? Color.dsGreen : Color.dsFg2
    }
}

/// The Board's work branch as a pull request (G6): a title and body, then it opens on GitHub.
struct WorkPRSheet: View {
    let engine: EngineController
    let work: WorkInfo
    let done: () -> Void
    @State private var title = ""
    @State private var prBody = ""
    @State private var draft = false
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Create pull request").font(.system(size: 15, weight: .semibold))
            Text("\(work.git?.branch ?? "") → \(work.git?.base ?? "")").font(.system(size: 12.5, design: .monospaced)).foregroundStyle(Color.dsFg2)
            TextField("Title", text: $title).textFieldStyle(.roundedBorder)
            TextEditor(text: $prBody).font(.system(size: 13)).scrollContentBackground(.hidden).padding(6).frame(height: 140)
                .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 8)).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color.dsLine, lineWidth: 0.5))
            Toggle("Open as a draft", isOn: $draft).toggleStyle(.checkbox)
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn) }
            HStack {
                Spacer()
                Button("Cancel", action: done).keyboardShortcut(.cancelAction)
                Button("Create pull request") {
                    busy = true
                    Task {
                        defer { busy = false }
                        do {
                            let pr = try await engine.createWorkPR(work, title: title, body: prBody, draft: draft)
                            if let url = URL(string: pr.url), ContentLink.allows(url) { NSWorkspace.shared.open(url) }
                            done()
                        } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
                    }
                }
                .keyboardShortcut(.defaultAction).disabled(busy || title.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(20)
        .frame(width: 520)
        .onAppear {
            let done = work.tasks.filter { $0.state == .done && $0.landed == nil }
            title = done.count == 1 ? done[0].title : "\(done.count) tasks from the board"
            prBody = done.map { "- \($0.id) \($0.title)" }.joined(separator: "\n")
        }
    }
}

/// Signing in with GitHub by device code (G4), while it runs: the code to enter on github.com, then done or why not.
@MainActor @Observable final class GitHubSignIn {
    var loginId: String?
    var code: String?
    var verificationURL: URL?
    var progress: String?
    var finished = false
    var error: String?

    func apply(_ event: ProviderAuthEvent) {
        switch event {
        case .deviceCode(let userCode, let uri, _):
            code = userCode
            verificationURL = URL(string: uri)
        case .progress(let message): progress = message
        case .done: finished = true; error = nil
        case .failed(let message): finished = true; error = message.isEmpty ? "Couldn't sign in." : message
        default: break
        }
    }
}

/// Connectors › GitHub (docs/spec/45 SA2), GitHub's one page since 2026-12-14: its sign-in (G4: through `gh`, by
/// device code, with a token of yours, or not at all), then where it's used: Build while signed in, and its tools in
/// conversations and agents (the GitHub connector, which uses the same sign-in) with what they may do.
struct GitHubPane: View {
    let engine: EngineController
    let back: () -> Void
    /// Adds the GitHub connector (its tools in conversations and agents).
    var connectTools: (() -> Void)?
    @State private var status: GitHubStatus?
    @State private var token = ""
    @State private var busy = false
    @State private var error: String?
    @State private var turningOff = false

    /// The GitHub connector and its account, when its tools are on.
    private var tools: (connector: ConnectorInfo, account: ConnectorInfo.Account)? {
        guard let c = engine.connectors.first(where: { $0.id == "github" }), let a = c.accounts.first else { return nil }
        return (c, a)
    }

    private var signingIn: GitHubSignIn? { engine.gitHubLogin }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingsBackLink(title: "Connectors", action: back)
            SettingsHeader(title: "GitHub", summary: "One sign-in for Build, and for your conversations and agents")
            CardTitle("Account")
            ListCard {
                HStack(spacing: 12) {
                    Image(systemName: status?.connected == true ? "checkmark.circle.fill" : "circle").foregroundStyle(status?.connected == true ? Color.dsGreen : Color.dsFg3)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(status?.connected == true ? "Signed in as \(status?.login ?? "")" : "Not signed in").font(.system(size: 13))
                        Text(status?.via == .gh ? "Through the GitHub CLI (gh)." : status?.via == .token ? "Kept in the Keychain." : (status?.error ?? "Sign in with GitHub, or with `gh auth login` in Terminal.")).font(.system(size: 11.5)).foregroundStyle(Color.dsFg2)
                    }
                    Spacer()
                    if status?.via == .token { Button("Sign out") { Task { await engine.signOutOfGitHub(); await reload() } }.buttonStyle(PillStyle(compact: true)) }
                    if status?.connected != true, status?.via != .gh, signingIn == nil {
                        Button("Sign in with GitHub…") { Task { await engine.signInToGitHub() } }.buttonStyle(PillStyle(kind: .primary, compact: true))
                    }
                }
                .padding(.horizontal, 14).frame(minHeight: 50)
                if let signingIn {
                    RowDivider(inset: 14)
                    GitHubDeviceSignIn(engine: engine, login: signingIn).padding(.horizontal, 14).padding(.vertical, 12)
                }
                if status?.via != .gh {
                    RowDivider(inset: 14)
                    HStack(spacing: 8) {
                        SecureField(status?.connected == true ? "Another personal access token (repo, workflow)" : "Or a personal access token (repo, workflow)", text: $token).textFieldStyle(.roundedBorder)
                        Button("Add") { add() }.buttonStyle(PillStyle(compact: true)).disabled(busy || token.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                }
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).padding(.top, 6) }
            if status?.connected == true || tools != nil {
                CardTitle("Where it's used").padding(.top, 22)
                ListCard {
                    SettingRow(title: "Build", subtitle: "Pull requests, checks and cloning") {
                        Text(status?.connected == true ? "While signed in" : "Sign in first").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    }
                    if let tools {
                        ToggleRow(title: "Conversations", subtitle: "Issues, pull requests and code. Agents can always use it", last: true, isOn: Binding(get: { tools.connector.chats }, set: { on in
                            Task { try? await engine.configure(ConnectorConfigureParams(connector: tools.connector.id, chats: on)) }
                        }))
                    } else {
                        SettingRow(title: "Conversations and agents", subtitle: "Issues, pull requests and code, with this sign-in", last: true) {
                            if let connectTools { Button("Turn On…", action: connectTools).buttonStyle(PillStyle(compact: true)) }
                        }
                    }
                }
            }
            // Its tools' permissions, as on any connector's page (they used to be on their own page here).
            if let tools {
                CardTitle("What it can do").padding(.top, 22)
                CapabilitiesCard(capabilities: tools.connector.capabilities) { capability, permission in
                    Task { await engine.setPermission(permission, for: capability, of: tools.connector) }
                }
                Button("Turn Off in Conversations and Agents…") { turningOff = true }
                    .buttonStyle(.plain).font(.system(size: 12.5)).foregroundStyle(Color.accentColor).padding(.top, 12)
            }
        }
        .alert("Turn off GitHub's tools?", isPresented: $turningOff) {
            Button("Turn Off", role: .destructive) {
                if let tools { Task { await engine.disconnect(account: tools.account) } }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Conversations and agents can no longer use GitHub. Build keeps your sign-in.")
        }
        .task {
            // A sign-in that finished while this page was closed: its row goes, the account shows.
            if signingIn?.finished == true, signingIn?.error == nil { await engine.cancelGitHubSignIn() }
            await reload()
        }
        .onChange(of: signingIn?.finished) { _, finished in
            guard finished == true, signingIn?.error == nil else { return }
            Task { await reload(); await engine.cancelGitHubSignIn() }
        }
        .onDisappear { if signingIn?.finished != false { Task { await engine.cancelGitHubSignIn() } } }
    }

    private func reload() async { status = await engine.gitHubStatus() }

    private func add() {
        busy = true
        Task {
            defer { busy = false }
            do { _ = try await engine.setGitHubToken(token); token = ""; error = nil; await reload() } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}

/// Signing in with GitHub by device code (G4): the code and what to do with it, then why it failed, if it did.
/// Settings › Connectors › GitHub and onboarding's Connect screen (docs/spec/54 §3.2) both show it.
struct GitHubDeviceSignIn: View {
    let engine: EngineController
    let login: GitHubSignIn
    @State private var copied = false

    var body: some View {
        if let failure = login.error {
            HStack(spacing: 8) {
                Label(failure, systemImage: "exclamationmark.triangle.fill").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                Spacer()
                Button("Close") { Task { await engine.cancelGitHubSignIn() } }.buttonStyle(PillStyle(compact: true))
                Button("Try Again") { copied = false; Task { await engine.signInToGitHub() } }.buttonStyle(PillStyle(kind: .primary, compact: true))
            }
        } else if let code = login.code {
            VStack(alignment: .leading, spacing: 10) {
                Text("Enter this code on GitHub to sign in:").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                HStack(spacing: 10) {
                    Text(code).font(.system(size: 22, weight: .semibold, design: .monospaced)).textSelection(.enabled)
                    Spacer()
                    Button("Cancel") { Task { await engine.cancelGitHubSignIn() } }.buttonStyle(PillStyle(compact: true))
                    Button(copied ? "Open GitHub" : "Copy Code and Open GitHub") {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(code, forType: .string)
                        copied = true
                        if let url = login.verificationURL { NSWorkspace.shared.open(url) }
                    }
                    .buttonStyle(PillStyle(kind: .primary, compact: true))
                }
                HStack(spacing: 6) {
                    ProgressView().controlSize(.mini)
                    Text(login.progress ?? (copied ? "Code copied. Waiting for GitHub…" : "Waiting for GitHub…")).font(.system(size: 11.5)).foregroundStyle(Color.dsFg2)
                }
            }
        } else {
            HStack(spacing: 6) {
                ProgressView().controlSize(.mini)
                Text("Asking GitHub for a code…").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
        }
    }

}

/// Clone (G5): one of your repositories, or any URL, into ~/Piopio as a new project.
/// Clone from GitHub… from the Projects + menu: the clone sheet, then the new project.
struct CloneHost: ViewModifier {
    let engine: EngineController
    @Binding var item: SidebarItem
    @State private var cloning = false

    func body(content: Content) -> some View {
        content
            .onReceive(NotificationCenter.default.publisher(for: .cloneRepository)) { _ in cloning = true }
            .sheet(isPresented: $cloning) {
                CloneSheet(engine: engine) { project in
                    cloning = false
                    if let project { item = .project(project.id) }
                }
            }
    }
}

struct CloneSheet: View {
    let engine: EngineController
    let done: (ProjectInfo?) -> Void
    @State private var repos: [GitHubRepo] = []
    /// Not signed in: a way to sign in right here, then your repositories (ux-ui audit 2026-12-12).
    @State private var status: GitHubStatus?
    @State private var source = ""
    @State private var filter = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Clone a repository").font(.system(size: 15, weight: .semibold))
            TextField("owner/name or a URL", text: $source).textFieldStyle(.roundedBorder).onSubmit(clone)
            if let status, status.connected != true {
                if let login = engine.gitHubLogin {
                    GitHubDeviceSignIn(engine: engine, login: login)
                } else {
                    HStack(spacing: 10) {
                        Text("Sign in to see your repositories, and to clone private ones.").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                        Spacer()
                        Button("Sign in with GitHub…") { Task { await engine.signInToGitHub() } }.buttonStyle(PillStyle(kind: .primary, compact: true))
                    }
                }
            }
            if !repos.isEmpty {
                TextField("Filter your repositories", text: $filter).textFieldStyle(.roundedBorder)
                List(repos.filter { filter.isEmpty || $0.fullName.localizedCaseInsensitiveContains(filter) }) { r in
                    Button { source = r.fullName } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(r.fullName).font(.system(size: 13, weight: source == r.fullName ? .semibold : .regular))
                                if r.private { Image(systemName: "lock").font(.system(size: 10)).foregroundStyle(Color.dsFg3) }
                            }
                            if let d = r.description { Text(d).font(.system(size: 12)).foregroundStyle(Color.dsFg2).lineLimit(1) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                .frame(height: 220)
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
            HStack {
                if busy { ProgressView().controlSize(.small); Text("Cloning…").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                Spacer()
                Button("Cancel") { done(nil) }.keyboardShortcut(.cancelAction)
                Button("Clone", action: clone).keyboardShortcut(.defaultAction).disabled(busy || source.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding(20)
        .frame(width: 500)
        .task { await load() }
        .onChange(of: engine.gitHubLogin?.finished) { _, finished in
            guard finished == true, engine.gitHubLogin?.error == nil else { return }
            Task { await engine.cancelGitHubSignIn(); await load() }
        }
        .onDisappear { if engine.gitHubLogin?.finished != false { Task { await engine.cancelGitHubSignIn() } } }
    }

    private func load() async {
        status = await engine.gitHubStatus()
        repos = (try? await engine.gitHubRepos()) ?? []
    }

    private func clone() {
        let repo = source.trimmingCharacters(in: .whitespaces)
        guard !repo.isEmpty, !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do { done(try await engine.clone(repo)) } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}

/// Work on an issue (roadmap PAR7): the project's open issues; the one you pick starts a Build conversation in a
/// worktree of its own, on a branch named after it, with the issue and its comments as the first message.
struct WorkOnIssueSheet: View {
    let engine: EngineController
    let cwd: String
    @Environment(\.dismiss) private var dismiss
    @State private var issues: [GitHubIssuesResult.Issue]?
    @State private var repo = ""
    @State private var picked: Int?
    @State private var filter = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Work on an issue").font(.system(size: 15, weight: .semibold))
            Text("Piopio works on it in a worktree of its own, on a branch named after the issue. Its pull request closes the issue.")
                .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            if let issues {
                if issues.isEmpty {
                    Text("\(repo) has no open issues.").font(.system(size: 12.5)).foregroundStyle(Color.dsFg3)
                } else {
                    TextField("Filter by title, label or number", text: $filter).textFieldStyle(.roundedBorder)
                    List(shown(issues), id: \.number) { i in
                        Button { picked = i.number } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: 6) {
                                    Text("#\(i.number)").font(.system(size: 13).monospacedDigit()).foregroundStyle(Color.dsFg3)
                                    Text(i.title).font(.system(size: 13, weight: picked == i.number ? .semibold : .regular)).lineLimit(1)
                                }
                                Text(([i.author] + i.labels + (i.comments > 0 ? ["\(i.comments) comment\(i.comments == 1 ? "" : "s")"] : [])).joined(separator: " · "))
                                    .font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                    .frame(height: 260)
                }
            } else if error == nil {
                HStack(spacing: 6) { ProgressView().controlSize(.small); Text("Reading the issues…").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
            HStack {
                if busy { ProgressView().controlSize(.small); Text("Starting…").font(.system(size: 12)).foregroundStyle(Color.dsFg2) }
                Spacer()
                Button("Cancel") { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Start", action: start).keyboardShortcut(.defaultAction).disabled(busy || picked == nil)
            }
        }
        .padding(20)
        .frame(width: 520)
        .task {
            do {
                let result = try await engine.gitHubIssues(cwd: cwd)
                repo = result.repo
                issues = result.issues
            } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }

    private func shown(_ all: [GitHubIssuesResult.Issue]) -> [GitHubIssuesResult.Issue] {
        let f = filter.trimmingCharacters(in: CharacterSet(charactersIn: "# ")).lowercased()
        guard !f.isEmpty else { return all }
        return all.filter { String($0.number) == f || $0.title.lowercased().contains(f) || $0.labels.contains { $0.lowercased().contains(f) } }
    }

    private func start() {
        guard let number = picked, !busy else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                let ref = try await engine.workOnIssue(cwd: cwd, number: number)
                dismiss()
                NotificationCenter.default.post(name: .selectBuildSession, object: ref.id)
            } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}
