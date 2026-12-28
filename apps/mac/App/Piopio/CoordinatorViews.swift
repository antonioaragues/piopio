import PiopioKit
import PiopioTranscript
import SwiftUI

// A project's coordinator (docs/spec/61 §4.4, docs/design/coordinator): the sheet that adds it from the project's menu,
// and the two options in its own … menu. Its conversation is an ordinary one (BuildSessionView), and its row in the
// sidebar is MainSidebar's.

/// "Add a coordinator to wiki": a drawing of what it does, and the one choice it has (docs/spec/61 §4.4).
struct AddCoordinatorSheet: View {
    let engine: EngineController
    let project: ProjectInfo
    /// The new conversation, or nil when you cancelled.
    let done: (ContainerRef?) -> Void
    @State private var adding = false
    @State private var askFirst = false
    @State private var problem: String?

    /// Without git, or in Read only, there are no copies to work on nor anything to merge.
    private var copies: Bool { project.approvalMode != .readOnly && project.branch != nil }

    private var threads: String {
        if copies { return "Each thread works on its own copy. You decide what to merge." }
        return project.approvalMode == .readOnly ? "Threads read this project and change nothing." : "Threads work in this folder, with the project's permissions."
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Add a coordinator to \(project.name)").font(.system(size: 20, weight: .bold)).fixedSize(horizontal: false, vertical: true)
            CoordinatorDrawing(merges: copies)
            Text(threads).font(.system(size: 13)).foregroundStyle(Color.dsFg2).fixedSize(horizontal: false, vertical: true)
            Rectangle().fill(Color.dsLine).frame(height: 0.5)
            Toggle(isOn: $askFirst) {
                Text("Ask before starting threads").font(.system(size: 13)).foregroundStyle(Color.dsFg).frame(maxWidth: .infinity, alignment: .leading)
            }
            .toggleStyle(.switch).controlSize(.small)
            .help("Each thread waits for your Start. You can change it later in the coordinator's … menu.")
            if let problem {
                Text(problem).font(.system(size: 12)).foregroundStyle(Color.dsFg).fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: 8) {
                Text("Uses more than one conversation").font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    .help("Each thread is a conversation of its own, with its own cost.")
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

    private func add() {
        adding = true
        problem = nil
        Task {
            do { done(try await engine.addCoordinator(to: project, askFirst: askFirst)) } catch {
                problem = (error as? EngineError)?.message ?? error.localizedDescription
                adding = false
            }
        }
    }
}

/// One conversation that becomes several threads, with the marks they have in Threads.
struct CoordinatorDrawing: View {
    let merges: Bool

    var body: some View {
        VStack(spacing: 0) {
            Text("Ask for everything here").font(.system(size: 13)).foregroundStyle(Color.dsFg)
                .frame(width: 190, height: 34).modifier(box)
            Branches().stroke(Color.dsFg3, lineWidth: 1).frame(height: 40)
            HStack(spacing: Self.gap) {
                thread("working", "Working")
                thread("done", merges ? "To review" : "Done")
                thread("needs_you", "Needs you")
            }
        }
        .padding(18)
        .background(Color.dsChip, in: RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("You ask for everything in one conversation, and it starts threads: some work, some are \(merges ? "ready to review" : "done"), some need you.")
    }

    fileprivate static let gap: CGFloat = 14
    private var box: DrawingBox { DrawingBox() }

    private func thread(_ state: String, _ title: String) -> some View {
        VStack(spacing: 8) {
            SubagentGlyph(state: state)
            Text(title).font(.system(size: 12)).foregroundStyle(Color.dsFg)
        }
        .frame(maxWidth: .infinity).frame(height: 62).modifier(box)
    }

    private struct DrawingBox: ViewModifier {
        func body(content: Content) -> some View {
            content
                .background(Color.dsCard, in: RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: DS.Radius.contentCard, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
        }
    }

    /// From the conversation's middle to the middle of each of three equal columns.
    private struct Branches: Shape {
        func path(in rect: CGRect) -> Path {
            let column = (rect.width - 2 * CoordinatorDrawing.gap) / 3
            let left = rect.minX + column / 2, right = rect.maxX - column / 2, y = rect.midY, r: CGFloat = 10
            var p = Path()
            p.move(to: CGPoint(x: rect.midX, y: rect.minY)); p.addLine(to: CGPoint(x: rect.midX, y: rect.maxY))
            p.move(to: CGPoint(x: left, y: rect.maxY))
            p.addArc(tangent1End: CGPoint(x: left, y: y), tangent2End: CGPoint(x: rect.midX, y: y), radius: r)
            p.addArc(tangent1End: CGPoint(x: right, y: y), tangent2End: CGPoint(x: right, y: rect.maxY), radius: r)
            p.addLine(to: CGPoint(x: right, y: rect.maxY))
            return p
        }
    }
}

/// Ask Before Starting Threads, in its … menu › Coordinator (CO5, CO15): with it on, a thread waits for your Start.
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
