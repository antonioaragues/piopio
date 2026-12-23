import PiopioKit
import SwiftUI

/// Setting up your cloud as it goes (docs/spec/30 §3.3, 33 §4): its steps, what's happening now, and, once it ended
/// without finishing, why and what it left. The engine keeps it, so this shows the same thing in the connect sheet,
/// in Settings › Cloud after the sheet closed, and after Piopio was quit halfway.
struct CloudOperationSteps: View {
    let operation: CloudOperation

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(operation.steps) { step in
                HStack(spacing: 8) {
                    Group {
                        switch step.state {
                        case .done: Image(systemName: "checkmark").foregroundStyle(Color.dsFg2)
                        case .active: ProgressView().controlSize(.mini)
                        case .failed: Image(systemName: "xmark").foregroundStyle(Color.dsWarn)
                        case .pending: Image(systemName: "circle").foregroundStyle(Color.dsFg3)
                        }
                    }
                    .font(.system(size: 11, weight: .semibold)).frame(width: 14)
                    Text(step.label).font(.system(size: 12.5)).foregroundStyle(step.state == .pending ? Color.dsFg3 : Color.dsFg)
                }
            }
        }
    }
}

/// A setup going on, in a bar and one line: what it's doing now (the connect sheet, Settings › Cloud).
struct CloudOperationProgress: View {
    let operation: CloudOperation

    private var fraction: Double {
        guard !operation.steps.isEmpty else { return 0 }
        let done = operation.steps.filter { $0.state == .done }.count
        // Half of the step going, so the first one shows something and the last never looks finished.
        return (Double(done) + (operation.steps.contains { $0.state == .active } ? 0.5 : 0)) / Double(operation.steps.count)
    }
    private var line: String {
        operation.detail ?? operation.steps.first { $0.state == .active }.map { "\($0.label)…" } ?? "Getting ready…"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ProgressView(value: fraction).tint(Color.dsFg).accessibilityLabel(operation.title)
            Text(line).font(.system(size: 12.5)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// Settings › Cloud: a setup going on (with Cancel), or one that ended without finishing (why, Remove what it left,
/// Dismiss). A finished one says nothing here: the cloud above shows it.
struct CloudOperationCard: View {
    let engine: EngineController
    let operation: CloudOperation
    @State private var busy = false
    @State private var error: String?
    @State private var confirmingRemove = false

    var body: some View {
        ListCard {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text(heading).font(.system(size: 13, weight: .semibold))
                    Spacer()
                    if operation.state == .running {
                        Button("Cancel") { act { try await engine.cancelCloudOperation() } }
                            .buttonStyle(PillStyle(compact: true)).disabled(busy)
                            .help("Stop here. What it made so far is taken away where it can be (a rented server is deleted).")
                    } else {
                        if let left = operation.left {
                            Button("Remove \(left.name)…") { confirmingRemove = true }.buttonStyle(PillStyle(kind: .primary, compact: true)).disabled(busy)
                        }
                        Button("Dismiss") { act { try await engine.dismissCloudOperation() } }
                            .buttonStyle(PillStyle(compact: true)).disabled(busy || operation.left != nil)
                            .help(operation.left != nil ? "Remove what it left first" : "Forget this setup")
                    }
                }
                if operation.state == .running { CloudOperationProgress(operation: operation) } else { CloudOperationSteps(operation: operation) }
                if operation.state != .running, let why = operation.error {
                    Text(why).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true)
                }
                if let error { Text(error).font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true) }
            }
            .padding(14)
        }
        .confirmationDialog("Remove \(operation.left?.name ?? "it")?", isPresented: $confirmingRemove) {
            Button("Remove", role: .destructive) { act { try await engine.removeCloudLeft() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(operation.left?.provider == .hetzner ? "Piopio deletes it at Hetzner, so its bill stops. It says so only once Hetzner confirms it." : "Piopio stops it and uninstalls it there, with its data.")
        }
    }

    private var heading: String {
        switch operation.state {
        case .running: operation.title
        case .failed: "\(operation.title) didn't finish"
        case .cancelled: "\(operation.title): cancelled"
        case .interrupted: "\(operation.title) stopped halfway"
        case .done: operation.title
        }
    }

    private func act(_ work: @escaping () async throws -> Void) {
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do { try await work() } catch { self.error = (error as? EngineError)?.message ?? error.localizedDescription }
        }
    }
}
