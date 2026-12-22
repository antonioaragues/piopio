import PiopioKit
import SwiftUI

/// Keep it always on, or bring it back (docs/spec/30 §3.2): before anything moves, what the agent uses and how each part
/// fares where it's going. What goes with it is a short list; what needs you comes after, with the way to fix it where
/// there is one (an app to connect for your cloud). Nothing moves until you say so.
struct MoveReviewSheet: View {
    let engine: EngineController
    let title: String
    let ref: ContainerRef
    let toCloud: Bool
    let onMove: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var checks: [MoveCheck]?
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 3) {
                Text(toCloud ? "Keep \(title) always on" : "Move \(title) to this Mac?").font(.system(size: 15, weight: .semibold))
                Text(toCloud ? "\(destination). It keeps going with your Mac off, and you can bring it back anytime." : "It runs here again, with what it did there.")
                    .font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            }
            if let checks {
                let ready = checks.filter { $0.status == .ready }
                let attention = checks.filter { $0.status != .ready }
                if !ready.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(ready, id: \.self) { check in MoveCheckRow(engine: engine, check: check) }
                    }
                }
                if !attention.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(toCloud ? "Needs your attention" : "Good to know").font(.system(size: 12, weight: .semibold)).foregroundStyle(Color.dsFg2)
                        ForEach(attention, id: \.self) { check in MoveCheckRow(engine: engine, check: check) }
                    }
                }
                if let login = engine.cloudAppLogin, let failure = login.error {
                    Text(failure).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true)
                }
            } else if let error {
                Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true)
            } else {
                HStack(spacing: 8) {
                    ProgressView().controlSize(.small)
                    Text("Checking what it uses…").font(.system(size: 12.5)).foregroundStyle(Color.dsFg2)
                }
            }
            HStack {
                Spacer()
                Button("Cancel") { dismiss() }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button(toCloud ? "Keep It Always On" : "Move to This Mac") { dismiss(); onMove() }
                    .buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction)
                    .disabled(checks == nil)
            }
        }
        .padding(20)
        .frame(width: 460)
        .task { await load() }
        // An app connected for the cloud from here: read again, so it shows as going with it.
        .onChange(of: engine.cloudAppLogin?.finished == true) { _, finished in
            if finished { Task { await load() } }
        }
    }

    private var destination: String {
        guard engine.cloud?.kind == .server else { return "In your Cloudflare account" }
        if let machine = engine.cloud?.machine { return "On your server, \(machine.name)" }
        return "On your server"
    }

    private func load() async {
        do {
            checks = try await engine.moveReview(ref, to: toCloud ? .cloud : .local)
            error = nil
        } catch {
            self.error = (error as? EngineError)?.message ?? error.localizedDescription
        }
    }
}

/// One part of a move and how it fares there, for agents and for conversations (CloudMoveSheet), with Connect for an app
/// your cloud lacks.
struct MoveCheckRow: View {
    let engine: EngineController
    let check: MoveCheck

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: icon(check.status)).font(.system(size: 11.5, weight: .semibold)).foregroundStyle(tint(check.status)).frame(width: 14)
            Text(check.text).font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            if let id = check.connect, let connector = engine.connectors.first(where: { $0.id == id }) {
                let busy = engine.cloudAppLogin?.connector.id == id && engine.cloudAppLogin?.finished == false
                Button(busy ? "Connecting…" : "Connect") { Task { await engine.connectForCloud(connector) } }
                    .buttonStyle(PillStyle(compact: true)).disabled(busy)
                    .help("Sign in to \(connector.name) for your cloud, in your browser: a sign-in of its own, kept there, not on this Mac")
            }
        }
    }

    private func icon(_ status: MoveCheck.Status) -> String {
        switch status {
        case .ready: "checkmark"
        case .setup: "exclamationmark.circle"
        case .mac: "laptopcomputer"
        case .limited: "minus.circle"
        }
    }

    private func tint(_ status: MoveCheck.Status) -> Color {
        status == .setup ? Color.dsWarn : Color.dsFg2
    }
}
