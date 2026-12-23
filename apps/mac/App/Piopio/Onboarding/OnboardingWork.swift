import AppKit
import PiopioKit
import SwiftUI

/// What you're working on (docs/spec/54 §3.5): folders with code found on this Mac and tools set up in other apps, and
/// whether you trust those folders. With neither, a place to drop one.
struct OnboardingWork: View {
    @Bindable var model: OnboardingModel
    /// A new project was made: there's nothing else to bring.
    let next: () -> Void
    @State private var showsAll = false
    @State private var targeted = false
    @State private var naming = false
    @State private var name = ""

    static func isEmpty(_ model: OnboardingModel) -> Bool { model.folders.isEmpty && model.tools.isEmpty }

    private var shown: [CodeFolders.Folder] { showsAll ? model.folders : Array(model.folders.prefix(5)) }

    var body: some View {
        Group {
            if Self.isEmpty(model) { empty } else { list }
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
        .alert("New project", isPresented: $naming) {
            TextField("Name", text: $name)
            Button("Create") {
                let name = name
                Task { if await model.makeProject(named: name) { next() } }
            }
            .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("I’ll make its folder in Piopio, in your home folder.")
        }
    }

    private var list: some View {
        VStack(alignment: .leading, spacing: 20) {
            NestTitle(title: "What are you working on?", line: "Your folders stay where they are. I only open the ones you choose.")
            VStack(spacing: 0) {
                ForEach(shown) { folder in
                    row(folder.url.lastPathComponent, line(folder), help: folder.url.path, on: Binding(
                        get: { model.ticked.contains(folder.id) },
                        set: { if $0 { model.ticked.insert(folder.id) } else { model.ticked.remove(folder.id) } }))
                }
                ForEach(model.tools) { tool in
                    row(tool.server.name, "a tool you use in \(tool.app)", help: tool.server.url ?? tool.server.command ?? "", on: Binding(
                        get: { model.tickedTools.contains(tool.id) },
                        set: { if $0 { model.tickedTools.insert(tool.id) } else { model.tickedTools.remove(tool.id) } }))
                }
            }
            HStack(spacing: 18) {
                if !showsAll, model.folders.count > shown.count { Button("Show \(model.folders.count - shown.count) more") { showsAll = true } }
                Button("Choose another folder…") { Self.choose(model) }
            }
            .buttonStyle(NestLinkStyle(size: 14, underlined: true))
            if model.folders.contains(where: { model.ticked.contains($0.id) }) {
                NestTrust(title: "I know what’s inside, and I trust it", line: "Claude and Codex only work in folders you trust. You choose how much I ask.", on: $model.trusts)
            }
            NestError(text: model.error)
        }
    }

    private func row(_ title: String, _ line: String, help: String, on: Binding<Bool>) -> some View {
        VStack(spacing: 0) {
            NestLine()
            Toggle(isOn: on) {
                HStack(spacing: 10) {
                    Text(title).font(.system(size: 16, weight: .semibold)).lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 8)
                    Text(line).font(.system(size: 13.5)).foregroundStyle(Color.dsFg2).lineLimit(1).layoutPriority(1)
                }
            }
            .toggleStyle(NestTickStyle())
            .padding(.vertical, 11)
            .help(help)
        }
    }

    private func line(_ f: CodeFolders.Folder) -> String {
        "\(f.app.map { "in \($0)" } ?? (f.git ? "code" : "folder")) · \(f.modified.formatted(.relative(presentation: .named)))"
    }

    private var empty: some View {
        VStack(alignment: .leading, spacing: 20) {
            NestTitle(title: "Is there a folder I can help with?", line: "Bills, photos, a book, some code: anything you keep in a folder. It stays where it is, and I only open that one.")
            VStack(spacing: 3) {
                Text("Drop a folder here").font(.system(size: 17, weight: .semibold))
                Text("from Finder or your desktop").font(.system(size: 14)).foregroundStyle(Color.dsFg2)
            }
            .frame(maxWidth: .infinity).padding(.vertical, 34)
            .background(targeted ? Color.nestYolk : .clear, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Color.dsFg3, style: StrokeStyle(lineWidth: 2, dash: [6, 5])))
            HStack(spacing: 4) {
                Text("Nothing yet?").foregroundStyle(Color.dsFg2)
                Button("Start a new project") { name = ""; naming = true }.buttonStyle(NestLinkStyle(size: 14, underlined: true))
                Text("and I’ll make its folder.").foregroundStyle(Color.dsFg2)
            }
            .font(.system(size: 14))
            NestError(text: model.error)
        }
    }

    static func choose(_ model: OnboardingModel) {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.allowsMultipleSelection = true
        panel.prompt = "Choose"
        guard panel.runModal() == .OK else { return }
        for url in panel.urls { model.add(url) }
    }
}
