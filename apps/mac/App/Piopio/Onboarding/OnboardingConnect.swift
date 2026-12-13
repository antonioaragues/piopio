import AppKit
import PiopioKit
import PiopioTranscript
import SwiftUI

/// Connect (docs/spec/54 §3.2): what this Mac already has, in three groups of boxed rows, and a yolk summary of what
/// it gets you. Every model row that says ✓ answered a real one-word message; the rest say why not.
struct OnboardingConnect: View {
    @Bindable var model: OnboardingModel
    @State private var showMissing = false
    @State private var adding: AddProviderRoute?
    @State private var targeted = false

    private var engine: EngineController { model.engine }
    private var foundAny: Bool { !model.readyAgents.isEmpty || !model.providers.isEmpty || !model.local.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            VStack(alignment: .leading, spacing: 6) {
                Text(foundAny || model.scanning ? "Your Mac is already set up." : "Let's give Piopio something to think with.")
                    .font(.system(size: 28, weight: .bold)).tracking(-0.6)
                Text(foundAny || model.scanning
                     ? "I found what you use and checked that each one answers. The search stayed on this Mac; each model got a one-word test."
                     : "Nothing to think with was found on this Mac. Pick one way below; keys and sign-ins go to your Keychain.")
                    .font(.system(size: 14.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 24) {
                    groups.frame(minWidth: 480, maxWidth: 600)
                    SummaryCard(model: model).frame(width: 290)
                }
                VStack(alignment: .leading, spacing: 20) {
                    groups
                    SummaryCard(model: model)
                }
            }
        }
        .onDrop(of: [.fileURL], isTargeted: $targeted) { providers in
            for provider in providers {
                _ = provider.loadObject(ofClass: URL.self) { url, _ in
                    guard let url, url.hasDirectoryPath else { return }
                    Task { @MainActor in model.add(url) }
                }
            }
            return true
        }
        .onChange(of: engine.providers) { _, _ in model.checkNew() }
        .sheet(item: $adding) { route in
            AddProviderSheet(engine: engine, start: route, detected: [], done: { adding = nil })
        }
        .sheet(isPresented: Binding(get: { engine.login != nil }, set: { if !$0 { Task { await engine.cancelLogin() } } })) {
            if let login = engine.login { ProviderSignInSheet(engine: engine, login: login) }
        }
    }

    private var groups: some View {
        VStack(alignment: .leading, spacing: 18) {
            group("To think with") { thinkWith }
            group(model.folders.isEmpty ? "To work in" : "To work in · found in your code folders") { workIn }
            group("Also found") { github }
            if let error = model.error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn) }
        }
    }

    private func group<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.system(size: 12)).foregroundStyle(Color.dsFg3).padding(.leading, 4)
            ListCard { content() }
        }
    }

    // MARK: To think with

    @ViewBuilder private var thinkWith: some View {
        if model.scanning, !model.heard.contains(.agents) {
            row { spinnerTile } text: { Text("Looking for Claude Code, Codex and Antigravity…").font(.system(size: 13)).foregroundStyle(Color.dsFg2) } trailing: { EmptyView() }
            RowDivider(inset: 58)
        }
        ForEach(model.readyAgents, id: \.id) { p in
            modelRow(p, tile: agentTile, title: p.name, subtitle: [p.billing, "signed in"].compactMap { $0 }.joined(separator: " · "))
            RowDivider(inset: 58)
        }
        ForEach(model.signedOutAgents, id: \.id) { p in
            row { agentTile } text: {
                Text(p.name).font(.system(size: 13.5, weight: .medium))
                Text("Installed, not signed in").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            } trailing: {
                if let command = p.agent?.signIn { CopyCommandButton(label: "Copy sign-in command", command: command) }
                Button("Check again") { Task { await model.scan() } }.buttonStyle(.plain).font(.system(size: 12.5)).foregroundStyle(Color.accentColor)
            }
            RowDivider(inset: 58)
        }
        ForEach(model.providers, id: \.id) { p in
            modelRow(p, tile: AnyView(tile(for: p)), title: p.name, subtitle: providerLine(p))
            RowDivider(inset: 58)
        }
        ForEach(model.local, id: \.baseUrl) { server in
            row { EndpointTile(name: server.name, size: 30) } text: {
                Text(server.name).font(.system(size: 13.5, weight: .medium))
                Text("\(server.models) model\(server.models == 1 ? "" : "s") on this Mac · free, nothing leaves it").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            } trailing: {
                Text("Added when you continue").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                toggle(server.baseUrl, name: server.name)
            }
            RowDivider(inset: 58)
        }
        if !foundAny, !model.scanning, let chatgpt = engine.providers.first(where: { $0.id == "openai" }), !chatgpt.isConnected {
            row { ProviderTile(provider: chatgpt, size: 30) } text: {
                Text("ChatGPT subscription").font(.system(size: 13.5, weight: .medium))
                Text("Sign in; usage counts against your Plus or Pro plan").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            } trailing: {
                Button("Sign in…") { Task { await engine.connect(chatgpt, method: .oauth) } }.buttonStyle(PillStyle(compact: true))
            }
            RowDivider(inset: 58)
        }
        KeyRow(model: model)
        RowDivider(inset: 14)
        HStack(spacing: 18) {
            Button("Other providers…") { adding = .catalog }
            Button("Custom endpoint…") { adding = .custom(nil) }
            if !model.missingAgents.isEmpty {
                Button(showMissing ? "Hide coding agents to install" : "More ways: \(ListFormatter.localizedString(byJoining: model.missingAgents.map(\.name)))") { withAnimation(.easeOut(duration: 0.15)) { showMissing.toggle() } }
            }
            Spacer()
        }
        .buttonStyle(.plain).font(.system(size: 12.5)).foregroundStyle(Color.accentColor)
        .padding(.horizontal, 14).frame(minHeight: 40)
        if showMissing {
            ForEach(model.missingAgents, id: \.id) { p in
                RowDivider(inset: 58)
                row { agentTile } text: {
                    Text(p.name).font(.system(size: 13.5, weight: .medium))
                    Text("Not on this Mac · install it, then sign in once in Terminal").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                } trailing: {
                    if let command = p.agent?.install { CopyCommandButton(label: "Copy install command", command: command) }
                }
            }
        }
    }

    /// A row that can answer: its test, and a switch.
    private func modelRow(_ p: ProviderInfo, tile: some View, title: String, subtitle: String) -> some View {
        row { tile } text: {
            Text(title).font(.system(size: 13.5, weight: .medium))
            Text(subtitle).font(.system(size: 12)).foregroundStyle(Color.dsFg3).lineLimit(1)
        } trailing: {
            switch model.pings[p.id] {
            case .checking?:
                HStack(spacing: 5) { ProgressView().controlSize(.mini); Text("Checking…") }.font(.system(size: 12)).foregroundStyle(Color.dsFg3)
            case .ok(let ms)?:
                Text("✓ answered in \(String(format: "%.1f", Double(ms) / 1000))s").font(.system(size: 12)).foregroundStyle(Color.dsGreen)
            case .failed(let why)?:
                Text(why).font(.system(size: 12)).foregroundStyle(Color.dsWarn).lineLimit(2).frame(maxWidth: 200, alignment: .trailing).help(why)
                Button("Retry") { model.retry(p.id) }.buttonStyle(.plain).font(.system(size: 12.5)).foregroundStyle(Color.accentColor)
            case nil:
                Text(p.status == .needsAttention ? (p.message ?? "Needs attention") : "Connected").font(.system(size: 12)).foregroundStyle(p.status == .needsAttention ? Color.dsWarn : Color.dsFg3).lineLimit(1)
            }
            toggle(p.id, name: p.name)
        }
    }

    private func toggle(_ id: String, name: String) -> some View {
        Toggle("Use \(name)", isOn: Binding(get: { model.isOn(id) }, set: { model.setOn(id, $0) }))
            .toggleStyle(.switch).controlSize(.small).labelsHidden()
            .disabled({ if case .failed = model.pings[id] { return true }; return false }())
    }

    private func providerLine(_ p: ProviderInfo) -> String {
        if let e = p.endpoint { return e.local ? "On this Mac · \(p.models) models" : "Your server · \(p.models) models" }
        return [p.billing ?? (p.connectedWith == .oauth ? "Signed in" : "API key"), "\(p.models) models"].joined(separator: " · ")
    }

    @ViewBuilder private func tile(for p: ProviderInfo) -> some View {
        if p.endpoint != nil { EndpointTile(name: p.name, size: 30) } else { ProviderTile(provider: p, size: 30) }
    }

    private var agentTile: AnyView {
        AnyView(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Color(nsColor: DS.bubble)).frame(width: 30, height: 30).overlay(AgentGlyph(size: 14)))
    }

    private var spinnerTile: some View {
        RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Color.dsChip).frame(width: 30, height: 30).overlay(ProgressView().controlSize(.mini))
    }

    // MARK: To work in

    @ViewBuilder private var workIn: some View {
        if model.folders.isEmpty {
            HStack(spacing: 10) {
                Text("No git repositories in your usual code folders. Drop a folder anywhere here, or").font(.system(size: 13)).foregroundStyle(Color.dsFg2)
                Button("Choose…") { choose() }.buttonStyle(PillStyle(compact: true))
                Spacer()
            }
            .padding(.horizontal, 14).frame(minHeight: 50)
        }
        ForEach(Array(model.folders.enumerated()), id: \.element.id) { i, folder in
            if i > 0 { RowDivider(inset: 44) }
            Toggle(isOn: Binding(get: { model.ticked.contains(folder.id) }, set: { on in if on { model.ticked.insert(folder.id) } else { model.ticked.remove(folder.id) } })) {
                HStack(spacing: 10) {
                    Text(folder.url.lastPathComponent).font(.system(size: 13.5))
                    Spacer()
                    Text(folderLine(folder)).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color.dsFg3).lineLimit(1)
                }
            }
            .toggleStyle(.checkbox)
            .padding(.horizontal, 14).frame(minHeight: 38)
        }
        if !model.folders.isEmpty {
            RowDivider(inset: 14)
            HStack {
                Text("Drop a folder anywhere here to add it, or").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                Button("Choose…") { choose() }.buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.accentColor)
                Spacer()
            }
            .padding(.horizontal, 14).frame(minHeight: 34)
        }
    }

    private func folderLine(_ f: CodeFolders.Folder) -> String {
        var parts: [String] = []
        if let branch = RecentFolder.branch(f.url) { parts.append(branch) } else if !f.git { parts.append("no git") }
        if f.usedWithPi { parts.append("used with pi") }
        parts.append(f.modified.formatted(.relative(presentation: .named)))
        return parts.joined(separator: " · ")
    }

    private func choose() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = true
        panel.prompt = "Add"
        guard panel.runModal() == .OK else { return }
        for url in panel.urls { model.add(url) }
    }

    // MARK: Also found

    @ViewBuilder private var github: some View {
        let status = model.github
        row {
            Image(systemName: status?.connected == true ? "checkmark.circle.fill" : "circle").font(.system(size: 16)).foregroundStyle(status?.connected == true ? Color.dsGreen : Color.dsFg3).frame(width: 30)
        } text: {
            Text("GitHub").font(.system(size: 13.5, weight: .medium))
            Text(githubLine(status)).font(.system(size: 12)).foregroundStyle(Color.dsFg3)
        } trailing: {
            if status?.connected != true, engine.gitHubLogin == nil, model.heard.contains(.github) {
                Button("Sign in with GitHub…") { Task { await engine.signInToGitHub() } }.buttonStyle(PillStyle(compact: true))
            }
        }
        if let login = engine.gitHubLogin {
            RowDivider(inset: 14)
            GitHubDeviceSignIn(engine: engine, login: login).padding(.horizontal, 14).padding(.vertical, 12)
                .onChange(of: login.finished) { _, finished in
                    guard finished, login.error == nil else { return }
                    Task { model.github = await engine.gitHubStatus(); await engine.cancelGitHubSignIn() }
                }
        }
    }

    private func githubLine(_ status: GitHubStatus?) -> String {
        guard model.heard.contains(.github), let status else { return "Looking…" }
        if status.connected { return "Signed in as @\(status.login ?? "") \(status.via == .gh ? "with gh" : "in the Keychain") · pull requests and checks" }
        return "Not signed in · for pull requests, checks and cloning"
    }

    // MARK: Row

    private func row<Tile: View, Lines: View, Trailing: View>(@ViewBuilder _ tile: () -> Tile, @ViewBuilder text: () -> Lines, @ViewBuilder trailing: () -> Trailing) -> some View {
        HStack(spacing: 12) {
            tile()
            VStack(alignment: .leading, spacing: 2) { text() }
            Spacer(minLength: 10)
            trailing()
        }
        .padding(.horizontal, 14).frame(minHeight: 54)
    }
}

/// Copies a Terminal command (an agent's install or sign-in), as Settings › Models does.
private struct CopyCommandButton: View {
    let label: String
    let command: String
    @State private var copied = false

    var body: some View {
        Button(copied ? "Copied" : label) {
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(command, forType: .string)
            copied = true
        }
        .buttonStyle(PillStyle(compact: true))
        .help(command)
    }
}

/// Or a key: OpenRouter, Anthropic or Google told apart by the key's prefix; checked as you paste, saved once it
/// checks out (as Settings does), then tested like any other row. Other providers go through Other providers….
private struct KeyRow: View {
    let model: OnboardingModel
    @State private var key = ""
    @State private var state: KeyState = .idle
    @State private var task: Task<Void, Never>?

    enum KeyState: Equatable { case idle, checking, saved(String), failed(String) }

    static func provider(for key: String) -> (id: String, name: String)? {
        if key.hasPrefix("sk-or-") { return ("openrouter", "OpenRouter") }
        if key.hasPrefix("sk-ant-") { return ("anthropic", "Anthropic") }
        if key.hasPrefix("AIza") { return ("google", "Google") }
        return nil
    }

    var body: some View {
        HStack(spacing: 10) {
            Text("Or a key").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).frame(width: 58, alignment: .leading)
            SecureField("Paste an OpenRouter, Anthropic or Google key", text: $key)
                .textFieldStyle(.plain)
                .font(.system(size: 12.5, design: .monospaced))
                .padding(.horizontal, 10).frame(height: 28)
                .background(Color.dsWin, in: RoundedRectangle(cornerRadius: 7))
                .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(Color.dsLine, lineWidth: 0.5))
                .onChange(of: key) { _, value in check(value) }
                .accessibilityLabel("Provider key")
            switch state {
            case .idle: EmptyView()
            case .checking: ProgressView().controlSize(.mini)
            case .saved(let name): Text("✓ \(name) saved").font(.system(size: 12)).foregroundStyle(Color.dsGreen)
            case .failed(let why): Text(why).font(.system(size: 12)).foregroundStyle(Color.dsWarn).lineLimit(1).help(why)
            }
        }
        .padding(.horizontal, 14).frame(minHeight: 48)
    }

    private func check(_ value: String) {
        task?.cancel()
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count > 12 else { state = .idle; return }
        guard let provider = Self.provider(for: trimmed) else { state = .failed("Not a key I recognize; try Other providers…"); return }
        state = .checking
        task = Task {
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            let result = await model.engine.verifyKey(provider.id, key: trimmed)
            guard !Task.isCancelled else { return }
            guard result?.ok != false else { state = .failed(result?.message ?? "That key was rejected."); return }
            do {
                try await model.engine.saveKey(provider.id, key: trimmed)
                key = ""
                state = .saved(provider.name)
                await model.pastedKey(for: provider.id)
            } catch {
                state = .failed((error as? EngineError)?.message ?? "Couldn't save the key.")
            }
        }
    }
}

/// What this gets you, in sentences (54 §3.2), on the soft yolk field.
private struct SummaryCard: View {
    @Bindable var model: OnboardingModel

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("What this gets you").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2)
            if let ref = model.defaultModel {
                VStack(alignment: .leading, spacing: 3) {
                    Text("\(Text("New conversations use \(model.name(of: ref)).").bold()) \(sentence(ref))")
                    changeMenu
                }
                let others = model.choices.filter { $0 != ref }
                if !others.isEmpty {
                    Text("\(Text("Also ready: \(ListFormatter.localizedString(byJoining: others.map { model.name(of: $0) })).").bold()) Pick them in any conversation's model menu.")
                }
            } else if let server = model.localOn.first {
                Text("\(Text("New conversations use \(server.name).").bold()) Free, and nothing leaves this Mac.")
            } else {
                Text("Nothing to think with yet.").bold()
                Text("Sign in, paste a key or add a local model on the left. You can also set it up later in Settings › Models.").foregroundStyle(Color.dsFg2)
            }
            if model.tickedCount > 0 {
                Text("\(Text("\(model.tickedCount) project\(model.tickedCount == 1 ? "" : "s"),").bold()) each with its conversations, diffs and terminal.")
            }
            if model.canContinue, !model.providers.contains(where: { model.isOn($0.id) && $0.connectedWith == .apiKey }) {
                Text("Agents that run in your cloud need a provider key. Add one when you make one.").foregroundStyle(Color.dsFg2)
            }
            if let checked = checkedLine {
                Rectangle().fill(Color.black.opacity(0.08)).frame(height: 0.5)
                Text(checked).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
        }
        .font(.system(size: 13)).lineSpacing(2)
        .fixedSize(horizontal: false, vertical: true)
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.dsYolkSoft, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private func sentence(_ ref: ModelRef) -> String {
        guard let p = model.provider(ref.provider) else { return "" }
        if p.isAgent || p.connectedWith == .oauth { return "\(p.billing.map { "Your \($0)" } ?? "Your plan"), no extra cost." }
        if p.endpoint?.local == true { return "Free, and nothing leaves this Mac." }
        return "Billed to your \(p.name) key."
    }

    @ViewBuilder private var changeMenu: some View {
        if model.choices.count > 1 {
            Menu("Change") {
                ForEach(model.choices, id: \.self) { ref in
                    Button { model.chosen = ref } label: {
                        Text("\(model.name(of: ref)) · \(model.provider(ref.provider)?.name ?? ref.provider)")
                        if ref == model.defaultModel { Image(systemName: "checkmark") }
                    }
                }
            }
            .menuStyle(.borderlessButton).fixedSize().foregroundStyle(Color.accentColor)
        }
    }

    private var checkedLine: String? {
        let results = model.pings.values
        guard !results.isEmpty, !results.contains(.checking) else { return results.isEmpty ? nil : "Checking each model…" }
        let ok = results.filter { if case .ok = $0 { return true }; return false }.count
        let failed = results.count - ok
        let answered = ok == 1 ? "1 model answered" : "\(ok) models answered"
        return failed == 0 ? "Checked just now: \(answered) a one-word test." : "Checked just now: \(answered); \(failed) didn't, and \(failed == 1 ? "is" : "are") off."
    }
}
