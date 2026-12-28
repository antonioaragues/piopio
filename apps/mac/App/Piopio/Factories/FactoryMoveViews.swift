import PiopioKit
import SwiftUI

// A factory moving to your server and back (docs/spec/56 §17.1, SF42): the sheet that says what goes and what's
// missing there, and the strips its page shows while it moves and while its server doesn't answer.

extension EngineController {
    func factoryMoveReview(_ id: String, to place: FactoryPlace) async throws -> FactoryMoveReview {
        if let demo = FactoryMoveDemo.review(to: place) { return demo }
        return try await moving().call("factories.move.review", FactoriesMoveReviewParams(id: id, to: place), as: FactoriesMoveReviewResult.self).review
    }

    /// Starts a move, or asks the server again about one it didn't answer. How it goes comes with the factory.
    func moveFactory(_ params: FactoriesMoveParams) async throws {
        _ = try await moving().call("factories.move", params, as: FactoriesMoveResult.self)
        await loadFactories()
    }

    /// Don't Move, or Dismiss for one that stayed where it was.
    func cancelFactoryMove(_ id: String) async throws {
        _ = try await moving().call("factories.move.cancel", FactoriesMoveCancelParams(id: id), as: FactoriesMoveCancelResult.self)
        await loadFactories()
    }

    func startFactoryHere(_ id: String) async throws {
        _ = try await moving().call("factories.startHere", FactoriesStartHereParams(id: id), as: FactoriesStartHereResult.self)
        await loadFactories()
    }

    private func moving() throws -> EngineClient {
        guard let client else { throw EngineError(code: "ENGINE_UNAVAILABLE", message: "Not connected") }
        return client
    }
}

/// Move…, or Bring Back to This Mac…: what goes, what's missing there with its fix in place, and the jobs under way.
struct FactoryMoveSheet: View {
    let engine: EngineController
    let factory: Factory
    let to: FactoryPlace
    let done: () -> Void
    @State private var review: FactoryMoveReview?
    @State private var gitHub: GitHubStatus?
    @State private var trust = true
    /// Another model for each station whose own isn't there.
    @State private var models: [String: String] = [:]
    @State private var jobs: FactoriesMoveParams.Jobs = .wait
    @State private var working = false
    @State private var updating = false
    @State private var error: String?

    private var up: Bool { to == .server }
    private var stopped: Bool { factory.state == .stopped }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text(up ? "Move “\(factory.name)” to your server?" : "Bring “\(factory.name)” back to this Mac?").font(.system(size: 15, weight: .semibold)).fixedSize(horizontal: false, vertical: true)
                Text(up ? "It takes issues and works there with this Mac closed. It never runs on both." : "It works here again, while this Mac is awake, and your server forgets it.")
                    .font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            if let review {
                box(up ? "What goes" : "What comes") {
                    ForEach(Array(review.goes.enumerated()), id: \.offset) { i, text in
                        if i > 0 { Divider() }
                        line("checkmark", text) { EmptyView() }
                    }
                }
                if !review.needs.isEmpty {
                    box(up ? "Before it goes" : "Before it comes") {
                        ForEach(Array(needs(review).enumerated()), id: \.offset) { i, n in
                            if i > 0 { Divider() }
                            need(n, review)
                        }
                    }
                }
                if !review.jobs.isEmpty { underWay(review.jobs) }
                if up { Text("Your server gets the project and runs its check first. If the check can't work there, the factory stays on this Mac.").font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
            } else if error == nil {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text(up ? "Asking your server…" : "Checking what comes…").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                }
            }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true).textSelection(.enabled) }
            HStack {
                Spacer()
                Button("Cancel", action: done).buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                if review == nil, error != nil {
                    Button("Try Again") { Task { await look() } }.buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
                } else {
                    Button(working ? "Moving…" : up ? "Move to Your Server" : "Bring Back to This Mac", action: move)
                        .buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction).disabled(!ready)
                }
            }
        }
        .padding(20)
        .frame(width: 520)
        .task { await look() }
        // Signed in from this sheet: what's missing is read again.
        .onChange(of: gitHub?.connected) { was, now in if now == true, was != true { Task { await look() } } }
    }

    // MARK: What's missing

    /// Each once: a station's model is picked in its own row.
    private func needs(_ r: FactoryMoveReview) -> [Need] {
        r.needs.filter { $0.what != .model }.map(Need.said) + r.models.filter { !$0.there }.map(Need.model)
    }

    private enum Need {
        case said(FactoryMoveReview.Need)
        case model(FactoryMoveModel)
    }

    @ViewBuilder private func need(_ n: Need, _ r: FactoryMoveReview) -> some View {
        switch n {
        case .said(let s):
            switch s.what {
            case .github:
                ServerGitHubRow(engine: engine, title: "Sign your server in to GitHub", note: "To get the project and open its pull requests", asksOnShow: false, status: $gitHub)
                    .padding(.horizontal, 14).padding(.vertical, 10)
            case .trust:
                line("checkmark.shield", "Trust \(factory.projectName) on your server", "It runs the project's scripts and checks with nobody asked") {
                    Toggle("Trust \(factory.projectName) on your server", isOn: $trust).toggleStyle(.checkbox).labelsHidden()
                }
            case .update:
                line("exclamationmark.triangle", "Your server needs an update to run factories", "It restarts on this version of Piopio's server. What's there stays.", warns: true) {
                    if updating { ProgressView().controlSize(.small) } else { Button("Update", action: update).buttonStyle(PillStyle(compact: true)) }
                }
            case .server:
                line("exclamationmark.triangle", s.text, warns: true) { Button("Cloud Settings…") { done(); openSettings(.cloud) }.buttonStyle(PillStyle(compact: true)) }
            case .workshop, .origin, .project, .model, .automations, .linear, .jira:
                line("exclamationmark.triangle", s.text, warns: true) { EmptyView() }
            }
        case .model(let m):
            line("cpu", "\(m.name) uses a model your server doesn't have", "\(name(m.model)) comes back with it") {
                Menu {
                    ForEach(engine.models.filter { FactoryWords.onServer($0, r.offered) }, id: \.self) { o in
                        Button(o.name) { models[m.station] = "\(o.provider)/\(o.id)" }
                    }
                } label: { Text(models[m.station].map(name) ?? "Pick another…").font(.system(size: 12)) }
                    .fixedSize().accessibilityLabel("The model \(m.name) uses on your server")
            }
        }
    }

    private func name(_ model: String) -> String { engine.models.first { "\($0.provider)/\($0.id)" == model }?.name ?? model }

    private var ready: Bool {
        guard let review, !working, !updating else { return false }
        return review.needs.allSatisfy { $0.what == .model || ($0.what == .trust && trust) } && review.models.allSatisfy { $0.there || models[$0.station] != nil }
    }

    // MARK: Jobs under way

    private func underWay(_ list: [FactoryMoveReview.Job]) -> some View {
        let asks = list.filter { $0.status == .waitingYou || $0.status == .waitingAccept }.count
        let one = list.count == 1
        return box(one ? "1 job under way" : "\(list.count) jobs under way") {
            choice(.wait, one ? "Wait for it to finish" : "Wait for them to finish",
                   stopped ? "The line is stopped, so \(one ? "it doesn't" : "they don't") finish. Resume it to wait." : "It takes nothing new meanwhile.\(asks == 0 ? "" : one ? " It waits for your answer." : asks == 1 ? " One waits for your answer." : " \(asks) wait for your answer.")")
                .disabled(stopped)
            Divider()
            choice(.cancel, one ? "Cancel it" : "Cancel them", one ? "Its evidence is kept" : "Their evidence is kept")
        }
    }

    private func choice(_ value: FactoriesMoveParams.Jobs, _ title: String, _ note: String) -> some View {
        Button { jobs = value } label: {
            HStack(spacing: 10) {
                Image(systemName: jobs == value ? "largecircle.fill.circle" : "circle").font(.system(size: 14)).foregroundStyle(jobs == value ? Color.accentColor : Color.dsFg3).frame(width: 16)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.system(size: 13)).foregroundStyle(Color.dsFg)
                    Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 14).padding(.vertical, 9)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(jobs == value ? .isSelected : [])
    }

    // MARK: Parts

    private func box<Rows: View>(_ title: String, @ViewBuilder rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.system(size: 13, weight: .semibold))
            VStack(spacing: 0, content: rows).settingsRows()
        }
    }

    private func line<Fix: View>(_ symbol: String, _ title: String, _ note: String = "", warns: Bool = false, @ViewBuilder fix: () -> Fix) -> some View {
        HStack(spacing: 10) {
            Image(systemName: symbol).font(.system(size: 13)).foregroundStyle(warns ? Color.dsWarn : Color.dsFg2).frame(width: 18)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 13)).fixedSize(horizontal: false, vertical: true)
                if !note.isEmpty { Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true) }
            }
            Spacer(minLength: 8)
            fix()
        }
        .padding(.horizontal, 14).padding(.vertical, 9)
    }

    // MARK: Doing it

    private func look() async {
        error = nil
        do {
            let r = try await engine.factoryMoveReview(factory.id, to: to)
            review = r
            if stopped { jobs = .cancel }
        } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
    }

    private func update() {
        updating = true
        Task {
            defer { updating = false }
            do { try await engine.updateCloud() } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription; return }
            await look()
        }
    }

    private func move() {
        guard ready, let review else { return }
        working = true
        error = nil
        let bind = review.models.compactMap { m in m.there ? nil : models[m.station].map { FactoriesMoveParams.Bind(station: m.station, runtime: $0) } }
        let asksTrust = review.needs.contains { $0.what == .trust }
        Task {
            defer { working = false }
            do {
                try await engine.moveFactory(FactoriesMoveParams(id: factory.id, to: to, jobs: review.jobs.isEmpty ? nil : jobs, trust: asksTrust ? trust : nil, bind: bind.isEmpty ? nil : bind))
                done()
            } catch {
                // A job may have started since: read again, so you choose for what's there now.
                let problem = (error as? EngineError)?.message ?? error.localizedDescription
                await look()
                self.error = problem
            }
        }
    }
}

/// On every tab of a factory's page: that it's moving, that it couldn't, or that its server doesn't answer.
struct FactoryPlaceStrip: View {
    let engine: EngineController
    let factory: Factory
    /// Its jobs that aren't finished.
    let underWay: Int
    @State private var trying = false
    @State private var confirmHere = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let m = factory.move { moving(m) }
            if let away = factory.away, factory.move?.state != .unanswered { gone(away) }
            if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsRed).fixedSize(horizontal: false, vertical: true) }
        }
        .sheet(isPresented: $trying) { FactoryMoveSheet(engine: engine, factory: factory, to: factory.move?.to ?? .server) { trying = false } }
        .confirmationDialog("Start again on this Mac?", isPresented: $confirmHere) {
            Button("Start Again Here", role: .destructive) { act { try await engine.startFactoryHere(factory.id) } }
        } message: {
            Text("Do this only if your server is gone. If it's still working, both could take the same issue until it answers again.\n\n\(lost)Issues that match now wait for you to pick them.")
        }
    }

    private var lost: String { underWay == 0 ? "" : "You lose the \(underWay == 1 ? "job" : "\(underWay) jobs") under way there. " }

    @ViewBuilder private func moving(_ m: FactoryMove) -> some View {
        let up = m.to == .server
        switch m.state {
        case .waiting:
            let n = m.jobs ?? underWay
            let when = n == 0 ? "its jobs finish" : n == 1 ? "1 job finishes" : "\(n) jobs finish"
            strip("clock", up ? "Moving when \(when)" : "Coming back when \(when)", "It takes nothing new meanwhile") { stay }
        case .moving:
            // Handed over, only the start is left: there's nothing to take back.
            strip(nil, up ? "Moving to your server" : "Coming back to this Mac", up ? "It's getting the project and running its check there" : "With its jobs and their conversations") { if !(up && factory.place == .server) { stay } }
        case .unanswered:
            strip("exclamationmark.triangle", "Your server didn't answer", "This Mac starts nothing until it does. It asks again by itself.") {
                if !(up && factory.place == .server) { stay }
                Button("Ask Again") { act { try await engine.moveFactory(FactoriesMoveParams(id: factory.id, to: m.to)) } }.buttonStyle(PillStyle(kind: .toolbar))
            }
        case .failed:
            strip("exclamationmark.triangle", up ? "It stayed on this Mac" : "It stayed on your server", m.problem ?? "") {
                Button("Dismiss") { act { try await engine.cancelFactoryMove(factory.id) } }.buttonStyle(PillStyle(kind: .toolbar))
                Button("Try Again…") { trying = true }.buttonStyle(PillStyle(kind: .toolbar))
            }
        }
    }

    private var stay: some View {
        Button("Don't Move") { act { try await engine.cancelFactoryMove(factory.id) } }.buttonStyle(PillStyle(kind: .toolbar))
    }

    private func gone(_ away: Factory.Away) -> some View {
        let at = FactoryWords.time(away.since)
        let said = away.why == .gone || engine.cloud?.connected == false
        let title = said ? away.text : "Your server hasn't answered since \(at)"
        return VStack(spacing: 0) {
            row("icloud.slash", title, "This is how the factory was \(said ? "at \(at)" : "then").\(away.why == .gone ? "" : " It may still be working there.")") { EmptyView() }
            Divider()
            row(nil, away.why == .gone ? "Its queue and settings are still here" : "If the server is gone for good", "") {
                Button("Start Again on This Mac…") { confirmHere = true }.buttonStyle(PillStyle(kind: .toolbar))
            }
        }
        .settingsRows()
    }

    /// `symbol` nil: it's under way.
    private func strip<Actions: View>(_ symbol: String?, _ title: String, _ note: String, @ViewBuilder actions: () -> Actions) -> some View {
        HStack(spacing: 12) {
            if let symbol { mark(symbol) } else { ProgressView().controlSize(.small).frame(width: 18) }
            words(title, note)
            Spacer(minLength: 8)
            actions()
        }
        .padding(.horizontal, 16).padding(.vertical, 11)
        .settingsRows()
    }

    private func row<Actions: View>(_ symbol: String?, _ title: String, _ note: String, @ViewBuilder actions: () -> Actions) -> some View {
        HStack(spacing: 12) {
            if let symbol { mark(symbol) }
            words(title, note)
            Spacer(minLength: 8)
            actions()
        }
        .padding(.horizontal, 16).padding(.vertical, 11)
    }

    private func mark(_ symbol: String) -> some View {
        Image(systemName: symbol).font(.system(size: 14)).foregroundStyle(symbol == "clock" ? Color.dsFg2 : Color.dsWarn).frame(width: 18)
    }

    private func words(_ title: String, _ note: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.system(size: 13, weight: .medium))
            if !note.isEmpty { Text(note).font(.system(size: 12)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true).textSelection(.enabled) }
        }
    }

    private func act(_ work: @escaping () async throws -> Void) {
        Task {
            do { try await work(); error = nil } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}

extension FactoryWords {
    /// A model your server runs: any of OpenRouter's, which it reaches with your key, or one it offers itself.
    static func onServer(_ m: ModelInfo, _ offered: [String] = []) -> Bool {
        !m.isAgent && (m.provider == "openrouter" || offered.contains("\(m.provider)/\(m.id)"))
    }
}

/// Captures: PIOPIO_DEMO_FACTORY_MOVE=sheet, back, server, waiting, moving, unanswered, failed or away shows a factory
/// of the scratch home in that state, with no server; ready or update, a server's card in Settings › Cloud.
@MainActor enum FactoryMoveDemo {
    static let kind: String? = DebugAutomation.enabled ? ProcessInfo.processInfo.environment["PIOPIO_DEMO_FACTORY_MOVE"] : nil

    static var cloud: CloudStatus? {
        guard let state = kind.flatMap(CloudStatus.Factories.State.init) else { return nil }
        return CloudStatus(connected: true, url: "https://server.example:8443", reachable: true, version: "0.2.0", kind: .server, factories: .init(state: state), agents: [])
    }

    static func shown(_ f: Factory) -> Factory {
        guard let kind else { return f }
        var f = f
        let at = ISO8601DateFormatter().string(from: Date().addingTimeInterval(-3_600))
        switch kind {
        case "server", "back": f.place = .server
        case "waiting": f.move = FactoryMove(to: .server, state: .waiting, jobs: 2, at: at)
        case "moving": f.move = FactoryMove(to: .server, state: .moving, at: at)
        case "unanswered": f.move = FactoryMove(to: .server, state: .unanswered, at: at)
        case "failed": f.move = FactoryMove(to: .server, state: .failed, problem: "The check gives no useful result on your server: it exited 127 without naming a failing test.", at: at)
        case "away":
            f.place = .server
            f.away = Factory.Away(since: at, why: .unreachable, text: "Your server doesn't answer.")
        default: break
        }
        return f
    }

    static func review(to place: FactoryPlace) -> FactoryMoveReview? {
        guard kind != nil else { return nil }
        let goes = ["The 4 items in its queue", "The issues labeled factory", "Its stations, their instructions and its limits", "Its history: 12 jobs"]
        let jobs = [FactoryMoveReview.Job(id: "a", title: "One", status: .working), FactoryMoveReview.Job(id: "b", title: "Two", status: .waitingYou)]
        guard place == .server else { return FactoryMoveReview(to: place, goes: goes, needs: [], jobs: Array(jobs.prefix(1)), models: [], offered: []) }
        let own = FactoryMoveModel(station: "implement", name: "Implement", model: "ollama/qwen3-coder", there: false)
        return FactoryMoveReview(to: place, goes: goes, needs: [.init(what: .github, text: ""), .init(what: .trust, text: ""), .init(what: .model, text: "")], jobs: jobs, models: [own], offered: [])
    }
}
