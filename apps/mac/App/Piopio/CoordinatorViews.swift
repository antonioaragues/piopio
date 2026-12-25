import PiopioKit
import SwiftUI

// A project's coordinator (docs/spec/61 §4.4, docs/design/coordinator): the sheet that adds it from the project's menu,
// and the two options in its own … menu. Its conversation is an ordinary one (BuildSessionView), and its row in the
// sidebar is MainSidebar's.

/// "Add a coordinator to wiki": what changes and what doesn't. It asks nothing; adding it opens its conversation.
struct AddCoordinatorSheet: View {
    let engine: EngineController
    let project: ProjectInfo
    /// The new conversation, or nil when you cancelled.
    let done: (ContainerRef?) -> Void
    @State private var adding = false
    @State private var problem: String?

    private var kept: String {
        let count = engine.sessions(in: project).filter(\.listed).count
        return switch count {
        case 0: "New conversations you start here work as always."
        case 1: "Your conversation stays as it is."
        default: "Your \(count) conversations stay as they are."
        }
    }

    private var threads: String {
        // Without git, or in Read only, there are no copies to work on.
        if project.approvalMode == .readOnly { return "They read this project and change nothing, as its permissions say." }
        if project.branch == nil { return "They work in this folder, with the project's permissions. In a git project, each has its own copy." }
        return "Each works on its own copy, so they don't overwrite each other. You decide what to merge."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Add a coordinator to \(project.name)").font(.system(size: 17, weight: .bold))
            Text("One conversation to ask for everything in this project. Piopio starts a thread for each piece of work there and tells you what needs you.")
                .font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 12) {
                fact("What you have", kept)
                fact("Its threads", threads)
                fact("Its cost", "Each thread is a conversation of its own, so it uses more than one conversation does.")
                fact("If you remove it", "Its threads become normal conversations.")
            }
            if let problem {
                Text(problem).font(.system(size: 12.5)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true)
            }
            HStack {
                Spacer()
                Button("Cancel") { done(nil) }.buttonStyle(PillStyle()).keyboardShortcut(.cancelAction)
                Button(adding ? "Adding…" : "Add Coordinator") { add() }
                    .buttonStyle(PillStyle(kind: .primary)).keyboardShortcut(.defaultAction).disabled(adding)
            }
            .padding(.top, 4)
        }
        .padding(22)
        .frame(width: 460)
    }

    private func fact(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.dsFg)
            Text(text).font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func add() {
        adding = true
        problem = nil
        Task {
            do { done(try await engine.addCoordinator(to: project)) } catch {
                problem = (error as? EngineError)?.message ?? error.localizedDescription
                adding = false
            }
        }
    }
}

/// Ask Before Starting Threads, in the coordinator's … menu (CO5, CO15): with it on, a thread waits for your Start.
struct CoordinatorAskFirst: View {
    let engine: EngineController
    let project: ProjectInfo

    var body: some View {
        Toggle("Ask Before Starting Threads", isOn: Binding(
            get: { project.coordinator?.askFirst == true },
            set: { on in Task { await engine.setCoordinator(of: project, askFirst: on) } }
        ))
    }
}

/// Remove Coordinator…: says what happens to its threads, and how many never start.
struct CoordinatorRemoval: ViewModifier {
    let engine: EngineController
    /// The project the conversation coordinates; nil for any other conversation.
    let project: ProjectInfo?
    @Binding var asking: Bool
    @State private var problem: String?

    private var message: String {
        let threads = project?.coordinator.map { engine.sides(of: $0.ref.id) } ?? []
        let queued = threads.filter { $0.side?.state == .queued }.count
        let staying = threads.count - queued
        var parts = ["This conversation stays, as a normal one."]
        if staying > 0 { parts.append("Its \(staying == 1 ? "thread becomes a normal conversation" : "\(staying) threads become normal conversations") too, and what's working goes on.") }
        if queued > 0 { parts.append("\(queued == 1 ? "One thread hasn't" : "\(queued) threads haven't") started and won't.") }
        parts.append("Its list of what you asked for is deleted.")
        return parts.joined(separator: " ")
    }

    func body(content: Content) -> some View {
        content
            .alert("Remove the coordinator from \(project?.name ?? "this project")?", isPresented: $asking) {
                Button("Remove", role: .destructive) { remove() }
                Button("Cancel", role: .cancel) {}
            } message: { Text(message) }
            .alert("The coordinator wasn't removed", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
                Button("OK", role: .cancel) {}
            } message: { Text(problem ?? "") }
    }

    private func remove() {
        guard let project else { return }
        Task {
            do { try await engine.removeCoordinator(from: project) } catch {
                problem = (error as? EngineError)?.message ?? error.localizedDescription
            }
        }
    }
}
