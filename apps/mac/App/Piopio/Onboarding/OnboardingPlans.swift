import AppKit
import PiopioKit
import SwiftUI

/// What Piopio thinks with (docs/spec/54 §3.4): the plans, keys and local models already on this Mac, each with a
/// switch and tested with a one-word message; or, with nothing found, four ways to get one.
struct OnboardingPlans: View {
    @Bindable var model: OnboardingModel
    @State private var adding: AddProviderRoute?

    private var engine: EngineController { model.engine }

    var body: some View {
        Group {
            if model.lookingFirst { looking } else if model.showsWays { ways } else { found }
        }
        .sheet(item: $adding) { route in
            AddProviderSheet(engine: engine, start: route, detected: [], done: { adding = nil })
        }
        .task(id: model.waiting) {
            // You're installing or signing in elsewhere: it's noticed without coming back to press anything.
            while model.waiting, !Task.isCancelled {
                try? await Task.sleep(for: .seconds(8))
                if !Task.isCancelled { await model.lookAgain() }
            }
        }
    }

    private var looking: some View {
        VStack(alignment: .leading, spacing: 22) {
            NestTitle(title: "Let me see what you already have", line: "I’m looking for Claude Code, Codex, Antigravity and models on this Mac. The search stays here.")
            ProgressView().controlSize(.small)
        }
    }

    // MARK: Found

    private var found: some View {
        VStack(alignment: .leading, spacing: 22) {
            NestTitle(title: headline, line: line)
            VStack(spacing: 0) {
                ForEach(model.readyAgents) { p in
                    row(p.id, title: OnboardingPlan.title(name: p.name, billing: p.billing), line: OnboardingPlan.line(name: p.name, billing: p.billing))
                }
                ForEach(model.providers) { p in row(p.id, title: title(p), line: line(p)) }
                ForEach(model.local, id: \.baseUrl) { server in
                    row(server.baseUrl, title: server.name, line: localLine(server.models))
                }
                ForEach(model.signedOutAgents) { p in signedOut(p) }
                if model.firstLook {
                    NestLine()
                    HStack(spacing: 8) { ProgressView().controlSize(.mini); Text("Still looking…").font(.system(size: 13.5)).foregroundStyle(Color.dsFg2) }
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                }
            }
            if !model.ways.isEmpty {
                Button("Use another account or a key…") {
                    model.way = model.ways[0]
                    model.addingAnother = true
                }
                .buttonStyle(NestLinkStyle(size: 14, underlined: true))
            } else {
                keyLink
            }
            NestError(text: model.error)
        }
    }

    private var headline: String {
        let plan = model.readyAgents.contains { $0.billing?.hasSuffix(" plan") == true } || model.providers.contains { $0.connectedWith == .oauth }
        let elsewhere = model.readyAgents.isEmpty && model.providers.allSatisfy { $0.endpoint?.local == true }
        return OnboardingPlan.headline(plan: plan, localOnly: elsewhere)
    }

    /// Says a model answered only when every one tested did.
    private var line: String {
        let pings = Array(model.pings.values)
        let answered = pings.filter { if case .ok = $0 { true } else { false } }.count
        if pings.contains(.checking) { return "I think with the AI you have. I found these on your Mac, and I’m checking that they answer." }
        if answered == model.answeringCount, answered > 0 {
            return answered == 1 ? "I think with the AI you have. I found this on your Mac, and it just answered me." : "I think with the AI you have. I found these on your Mac, and each one just answered me."
        }
        return "I think with the AI you have. This is what I found on your Mac."
    }

    private func title(_ p: ProviderInfo) -> String {
        p.connectedWith == .oauth ? p.billing ?? p.name : p.name
    }

    private func line(_ p: ProviderInfo) -> String {
        if let e = p.endpoint { return e.local ? localLine(p.models) : "Your server · \(p.models) model\(p.models == 1 ? "" : "s")" }
        return p.connectedWith == .oauth ? "Signed in · no extra cost" : "Your key · you pay for what you use"
    }

    private func localLine(_ models: Int) -> String { "\(models) model\(models == 1 ? "" : "s") that never leave\(models == 1 ? "s" : "") this Mac · free" }

    private func row(_ id: String, title: String, line: String) -> some View {
        let failure: String? = if case .failed(let why)? = model.pings[id] { why } else { nil }
        return VStack(spacing: 0) {
            NestLine()
            HStack(spacing: 14) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.system(size: 16, weight: .semibold))
                    Text(failure ?? line).font(.system(size: 13.5)).foregroundStyle(failure == nil ? Color.dsFg2 : Color.dsWarn)
                        .lineLimit(3).fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                Spacer(minLength: 8)
                if model.pings[id] == .checking { ProgressView().controlSize(.small).accessibilityLabel("Checking \(title)") }
                if failure != nil { Button("Retry") { model.retry(id) }.buttonStyle(NestLinkStyle(size: 14, underlined: true)) }
                Toggle("Use \(title)", isOn: Binding(get: { model.isOn(id) }, set: { model.setOn(id, $0) }))
                    .toggleStyle(NestSwitchStyle())
                    .disabled(failure != nil)
            }
            .padding(.vertical, 13)
        }
    }

    private func signedOut(_ p: ProviderInfo) -> some View {
        VStack(spacing: 0) {
            NestLine()
            HStack(spacing: 14) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(p.name).font(.system(size: 16, weight: .semibold))
                    Text(model.waiting ? "Run it in Terminal. I’ll notice when you’re in." : "On this Mac, but signed out").font(.system(size: 13.5)).foregroundStyle(Color.dsFg2)
                }
                Spacer(minLength: 8)
                if let command = p.agent?.signIn {
                    Button("Copy Sign-in Command") {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(command, forType: .string)
                        model.waiting = true
                    }
                    .buttonStyle(NestLinkStyle(size: 14, underlined: true)).help(command)
                }
            }
            .padding(.vertical, 13)
        }
    }

    // MARK: Ways to get one

    private var ways: some View {
        VStack(alignment: .leading, spacing: 20) {
            NestTitle(
                title: model.foundAny ? "What else do you have?" : "First, I need something to think with",
                line: model.foundAny ? "Choose one and I’ll add it to the others." : "I don’t come with a brain of my own: I use yours. I didn’t find one on this Mac. Which of these sounds like you?")
            VStack(spacing: 6) {
                ForEach(model.ways, id: \.self) { way in option(way) }
            }
            keyLink
            NestError(text: model.error)
        }
    }

    private var keyLink: some View {
        Button("I have a key from somewhere else…") { adding = .catalog }.buttonStyle(NestLinkStyle(size: 14, underlined: true))
    }

    private func option(_ way: OnboardingModel.Way) -> some View {
        let on = model.way == way, words = words(way)
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                model.way = way
                model.waiting = false
            } label: {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text(words.title).font(.system(size: 16, weight: .semibold)).foregroundStyle(Color.dsFg)
                        Spacer(minLength: 8)
                        Text(words.cost).font(.system(size: 13.5)).foregroundStyle(Color.dsFg2)
                    }
                    if on { Text(words.line).font(.system(size: 14)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
                }
                .padding(.horizontal, 16).padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(on ? .isSelected : [])
            if on, way == .openrouter { KeyField(model: model).padding(.horizontal, 16).padding(.bottom, 14) }
        }
        .modifier(NestChoice(on: on, radius: 14))
    }

    private func words(_ way: OnboardingModel.Way) -> (title: String, cost: String, line: String) {
        switch way {
        case .chatgpt: ("I pay for ChatGPT", "uses your plan", "Sign in with your account in the browser, and that’s it.")
        case .claude:
            if model.waiting { ("I pay for Claude", "uses your plan", "Copied. Paste it in Terminal and sign in there. I’m watching for it.") }
            else if model.claude?.status == .needsAttention { ("I pay for Claude", "uses your plan", "Claude Code is here, but signed out. Sign in once in Terminal. I’ll notice when it’s ready.") }
            else { ("I pay for Claude", "uses your plan", "It works through Claude Code: install it and sign in once in Terminal. I’ll notice when it’s ready.") }
        case .openrouter: ("I’m starting from zero", "pay for what you use", "One OpenRouter key opens models from every major lab. I’ll keep it in your Keychain.")
        case .local: ("Nothing may leave my Mac", "free", model.waiting ? "Install it, open it and download a model. I’m watching for it." : "Install Ollama or LM Studio and open it. I’ll find it. It’s slower, and private.")
        }
    }
}

/// A key, told apart by its prefix; checked as you paste, saved once it checks out (as Settings does), then tested like
/// anything else.
private struct KeyField: View {
    let model: OnboardingModel
    @State private var key = ""
    @State private var state: KeyState = .idle
    @State private var task: Task<Void, Never>?

    enum KeyState: Equatable { case idle, checking, failed(String) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                SecureField("Paste your key here", text: $key)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13, design: .monospaced))
                    .onChange(of: key) { _, value in check(value) }
                    .accessibilityLabel("Key")
                if state == .checking { ProgressView().controlSize(.mini) }
            }
            .padding(.horizontal, 12).frame(height: 34)
            .background(Color.dsCard, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
            if case .failed(let why) = state { NestError(text: why) }
        }
    }

    private func check(_ value: String) {
        task?.cancel()
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count > 12 else { state = .idle; return }
        guard let provider = ProviderKey.provider(for: trimmed) else { state = .failed("I can’t tell whose key this is. Use the link below and choose its provider."); return }
        state = .checking
        task = Task {
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            let result = await model.engine.verifyKey(provider.id, key: trimmed)
            guard !Task.isCancelled else { return }
            guard result?.ok != false else { state = .failed(result?.message ?? "\(provider.name) didn’t accept that key."); return }
            do {
                try await model.engine.saveKey(provider.id, key: trimmed)
                key = ""
                state = .idle
                model.addingAnother = false
                await model.pastedKey(for: provider.id)
            } catch {
                state = .failed((error as? EngineError)?.message ?? "Couldn’t save the key.")
            }
        }
    }
}
