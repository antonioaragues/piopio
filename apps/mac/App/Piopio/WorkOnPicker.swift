import PiopioKit
import PiopioTranscript
import SwiftUI

/// Where a conversation in a git project works (docs/spec/18 CF11): the folder as it is, a new branch, or a worktree.
enum WorkOnChoice: String, CaseIterable {
    case folder, branch, worktree
    var symbol: String {
        switch self {
        case .folder: "folder"
        case .branch: "arrow.triangle.branch"
        case .worktree: "square.on.square"
        }
    }
}

/// What's chosen for the next conversation. The name and the base only count for a new branch or a worktree.
struct WorkOnDraft: Equatable {
    var choice: WorkOnChoice = .folder
    /// The branch's name as you wrote it; nil takes the one Piopio suggests from your message.
    var name: String?
    /// The branch it starts from; nil, the one the folder is on.
    var base: String?
    var suggested = ""

    var branchName: String { name ?? suggested }
}

/// The project folder as the picker needs it.
struct WorkOnFolder {
    var branch: String
    var branches: [String]
    /// Files changed and not committed.
    var changes: Int
    /// Another conversation is working in the folder itself.
    var busy: Bool
}

/// The popover of the pill's right half: the three places, and for the two that make a branch, its name and where it
/// starts.
struct WorkOnPicker: View {
    @Binding var draft: WorkOnDraft
    let folder: WorkOnFolder
    let done: () -> Void
    @FocusState private var naming: Bool

    private var base: String { draft.base ?? folder.branch }
    private var problem: String? { draft.name.flatMap { BranchName.problem($0, existing: folder.branches) } }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(WorkOnChoice.allCases, id: \.self) { choice in
                row(choice)
                if choice == draft.choice, choice != .folder { fields }
            }
        }
        .padding(6)
        .frame(width: 400)
        .onAppear { if problem != nil { naming = true } }
    }

    private func row(_ choice: WorkOnChoice) -> some View {
        let on = choice == draft.choice
        let note = note(choice)
        return Button {
            if choice == .folder { draft = WorkOnDraft(suggested: draft.suggested); done() } else { draft.choice = choice; naming = true }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: choice.symbol).font(.system(size: 12)).foregroundStyle(Color.dsFg2).frame(width: 16)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title(choice)).font(.system(size: 13)).foregroundStyle(Color.dsFg).lineLimit(1).truncationMode(.middle)
                    Text(note.text).font(.system(size: 12)).foregroundStyle(note.warns ? Color.dsWarn : Color.dsFg2).fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if on { Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).foregroundStyle(Color.dsFg2) }
            }
            .padding(.horizontal, 10).padding(.vertical, 7)
        }
        .buttonStyle(WorkOnRowStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func title(_ choice: WorkOnChoice) -> String {
        switch choice {
        case .folder: "In the folder, on \(folder.branch)"
        case .branch: "New branch"
        case .worktree: "Worktree"
        }
    }

    /// What it means for your files, said before you choose it.
    private func note(_ choice: WorkOnChoice) -> (text: String, warns: Bool) {
        let changes = "your \(folder.changes) uncommitted change\(folder.changes == 1 ? "" : "s")"
        switch choice {
        case .folder: return folder.busy ? ("Another conversation is working here", true) : ("Works on your files as they are", false)
        case .branch:
            if folder.busy { return ("Switches the folder for the other conversation too", true) }
            return folder.changes > 0 ? ("Your folder switches, with \(changes)", false) : ("Your folder switches to it when you send", false)
        case .worktree: return folder.changes > 0 ? ("A separate copy, without \(changes)", false) : ("A separate copy; your folder isn't touched", false)
        }
    }

    /// Cleared with nothing suggested yet, it's named from the message again.
    private func rename(_ typed: String) {
        guard typed != draft.branchName else { return }
        draft.name = typed.isEmpty && draft.suggested.isEmpty ? nil : typed
    }

    private var fields: some View {
        Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 10, verticalSpacing: 7) {
            GridRow {
                Text("Name").foregroundStyle(Color.dsFg2)
                VStack(alignment: .leading, spacing: 4) {
                    TextField("Name", text: Binding(get: { draft.branchName }, set: { rename($0) }), prompt: Text("Named from your message").foregroundStyle(Color.dsFg3))
                        .textFieldStyle(.plain).labelsHidden().focused($naming)
                        .padding(.horizontal, 8).padding(.vertical, 5)
                        .background(Color.dsCardField, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                        .onSubmit { if problem == nil { done() } }
                        .accessibilityLabel("Branch name")
                    if let problem { Text(problem).font(.system(size: 12)).foregroundStyle(Color.dsRed) }
                    if draft.name != nil, !draft.suggested.isEmpty, draft.name != draft.suggested {
                        Button("Use \(draft.suggested)") { draft.name = nil }
                            .buttonStyle(.link).font(.system(size: 12)).lineLimit(1).truncationMode(.middle)
                    }
                }
            }
            GridRow {
                Text("From").foregroundStyle(Color.dsFg2)
                VStack(alignment: .leading, spacing: 4) {
                    Picker("From", selection: Binding(get: { base }, set: { draft.base = $0 == folder.branch ? nil : $0 })) {
                        ForEach(folder.branches.contains(folder.branch) ? folder.branches : [folder.branch] + folder.branches, id: \.self) { b in
                            Text(b == folder.branch ? "\(b) (where you are)" : b).tag(b)
                        }
                    }
                    .labelsHidden().accessibilityLabel("Starts from")
                    // Git keeps what you changed when it can, and refuses when the two branches differ in those files.
                    if draft.choice == .branch, draft.base != nil, folder.changes > 0 {
                        Text("Git may refuse with uncommitted changes. If it does, nothing starts and your message is kept.")
                            .font(.system(size: 12)).foregroundStyle(Color.dsWarn).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
        .font(.system(size: 13))
        .padding(.leading, 36).padding(.trailing, 10).padding(.top, 2).padding(.bottom, 10)
    }
}

private struct WorkOnRowStyle: ButtonStyle {
    @State private var hovering = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(hovering || configuration.isPressed ? Color.dsChip : .clear, in: RoundedRectangle(cornerRadius: DS.Radius.row, style: .continuous))
            .contentShape(Rectangle())
            .onHover { hovering = $0 }
    }
}
