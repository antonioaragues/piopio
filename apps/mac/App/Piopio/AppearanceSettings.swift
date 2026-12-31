import PiopioKit
import PiopioTranscript
import SwiftUI

// Settings › Appearance (docs/design/themes): the theme and how it looks (light, dark or as the Mac is), the colour of what waits for you and the size
// of the conversation's text, with a preview beside them. Everything changes at once, the whole app with it.

struct AppearancePane: View {
    @State private var mode = AppAppearance.current
    /// What New theme… just made: "“My theme.json” is in your Themes folder…".
    @State private var created: String?
    @Environment(\.colorScheme) private var scheme

    private var look: LookChoice { Look.shared.choice }

    var body: some View {
        SettingsHeader(title: "Appearance", summary: "How Piopio looks: its colours and the size of its text.")
        // Side by side when the window is wide enough, the preview under the choices when it isn't.
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .top, spacing: 28) {
                choices.frame(minWidth: 540)
                AppearancePreview().frame(width: 340)
            }
            VStack(alignment: .leading, spacing: 22) {
                choices
                AppearancePreview()
            }
        }
    }

    private var choices: some View {
        VStack(alignment: .leading, spacing: 0) {
            CardTitle(title: "Theme") {
                Button("Open Themes Folder") { ThemesFolder.reveal() }
                    .buttonStyle(.plain).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
            }
            VStack(alignment: .leading, spacing: 0) {
                LazyVGrid(columns: Self.columns, alignment: .leading, spacing: 16) {
                    ForEach(Themes.all) { theme in
                        ThemeTile(theme: theme, dark: theme.darkOnly || scheme == .dark, selected: theme.id == look.theme.id) { choose(theme) }
                    }
                }
                // Yours: the files in the Themes folder, a broken one saying what's wrong, and a new one to start from.
                HStack(spacing: 10) {
                    Text("Yours").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                    Rectangle().fill(Color.dsLine).frame(height: 0.5)
                }
                .padding(.top, 18).padding(.bottom, 12)
                LazyVGrid(columns: Self.columns, alignment: .leading, spacing: 16) {
                    ForEach(Look.shared.yours) { entry in
                        switch entry {
                        case .theme(let theme):
                            ThemeTile(theme: theme, dark: theme.darkOnly || scheme == .dark, selected: theme.id == look.theme.id) { choose(theme) }
                        case .broken(let file, let problem):
                            BrokenThemeTile(file: file, problem: problem)
                        }
                    }
                    NewThemeTile(from: look.theme.name) { newTheme() }
                }
                if let created {
                    Text(created).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 14)
                }
                Rectangle().fill(Color.dsLine).frame(height: 0.5).padding(.top, 16).padding(.bottom, 12)
                // How the chosen theme looks: light, dark or as the Mac is. One choice for every theme; a theme that's
                // always dark says so instead.
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(look.theme.name).font(.system(size: 13))
                        Text(modeNote).font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                    }
                    Spacer(minLength: 16)
                    if !look.theme.darkOnly && !look.theme.lightOnly {
                        NeutralSegmented(selection: Binding(get: { mode }, set: { mode = $0; $0.save() }),
                                         options: AppAppearance.allCases.map { (value: $0, title: $0.title) })
                            .frame(width: 220)
                            .accessibilityLabel("Light or dark")
                    }
                }
            }
            .padding(14)
            .settingsRows()
            .padding(.bottom, 22)

            ListCard {
                SettingRow(title: "Waiting on you", subtitle: "Approvals, questions and the dot beside a conversation") {
                    HStack(spacing: 12) {
                        ForEach(WaitingColor.allCases) { color in
                            WaitingSwatch(color: color, theme: look.theme, dark: look.theme.darkOnly || scheme == .dark, selected: color == look.waiting) {
                                var next = look; next.waiting = color; Look.shared.set(next)
                            }
                        }
                        // The first circle and the one of the same colour look alike: the name says which is chosen.
                        Text(look.waiting == .theme ? "The theme’s" : look.waiting.title)
                            .font(.system(size: 12)).foregroundStyle(Color.dsFg2)
                            .frame(width: 76, alignment: .leading)
                            .accessibilityHidden(true)
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel("Waiting on you colour")
                }
                ToggleRow(title: "Translucent sidebar", subtitle: "Your desktop shows through it, blurred, as in Finder",
                          isOn: Binding(get: { look.translucentSidebar }, set: { on in var next = look; next.translucentSidebar = on; Look.shared.set(next) }))
                SettingRow(title: "Text size", subtitle: "Answers and your messages", last: true) {
                    NeutralSegmented(selection: Binding(get: { look.textSize }, set: { size in var next = look; next.textSize = size; Look.shared.set(next) }),
                                     options: TextSize.allCases.map { (value: $0, title: $0.title) })
                        .frame(width: 280)
                        .accessibilityLabel("Text size")
                }
            }
        }
    }

    private static let columns = [GridItem(.adaptive(minimum: 116), spacing: 14, alignment: .top)]

    private var modeNote: String {
        if look.theme.darkOnly { return "Always dark" }
        if look.theme.lightOnly { return "Always light" }
        return switch mode {
        case .system: "Light or dark, as your Mac is"
        case .light: "Light, whatever your Mac does"
        case .dark: "Dark, whatever your Mac does"
        }
    }

    private func choose(_ theme: Theme) {
        let wasFixed = look.theme.darkOnly || look.theme.lightOnly
        var next = look
        next.theme = theme
        Look.shared.set(next)
        // In and out of a theme that's always dark or always light: the app's light or dark follows.
        if wasFixed || theme.darkOnly || theme.lightOnly { mode.apply() }
    }

    /// A copy of the chosen theme in the Themes folder, chosen and open in your editor: change a colour, save, and
    /// Piopio changes with it.
    private func newTheme() {
        do {
            let file = try ThemeFile.create(from: look.theme)
            Look.shared.reloadYours()
            if case .theme(let theme)? = Look.shared.yours.first(where: { $0.id == "user:" + file.deletingPathExtension().lastPathComponent }) { choose(theme) }
            let editor = Editor.preferred
            if let editor { editor.open(file.path) } else { NSWorkspace.shared.open(file) }
            created = "\u{201C}\(file.lastPathComponent)\u{201D} is in your Themes folder and open in \(editor?.name ?? "your editor"). Save it and Piopio changes with it."
        } catch {
            created = "Couldn't make a new theme: \(error.localizedDescription)"
        }
    }
}

/// A theme as a small window: the sidebar, the content card with a message, an answer and its link, and the composer
/// with the dot of what waits for you. Drawn in the theme's own colours, whatever the app's are.
private struct ThemeTile: View {
    let theme: Theme
    let dark: Bool
    let selected: Bool
    let action: () -> Void

    var body: some View {
        let p = theme.palette(dark: dark)
        let line = Color(nsColor: p.ink.alpha(min(1, (dark ? 0.09 : 0.08) * p.edge)).ns)
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 0) {
                    VStack(alignment: .leading, spacing: 6) {
                        bar(p.fg3, 1); bar(p.fg3, 0.7); bar(p.fg3, 0.85)
                        Spacer(minLength: 0)
                    }
                    .padding(.vertical, 11).padding(.horizontal, 6)
                    .frame(width: 32)
                    VStack(alignment: .leading, spacing: 5) {
                        HStack { Spacer(minLength: 0); RoundedRectangle(cornerRadius: 4).fill(color(p.bubble)).frame(width: 30, height: 10) }
                        bar(p.fg, 1)
                        bar(p.link ?? RGBA(0x0A84FF), 0.4)
                        Spacer(minLength: 0)
                        RoundedRectangle(cornerRadius: 5).fill(color(p.card))
                            .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(line, lineWidth: 1))
                            .overlay(alignment: .leading) { Circle().fill(color(p.waiting)).frame(width: 6, height: 6).padding(.leading, 5) }
                            .frame(height: 14)
                    }
                    .padding(8)
                    .background(color(p.win), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(line, lineWidth: 1))
                    .padding([.vertical, .trailing], 5)
                }
                .frame(height: 84)
                .background(color(p.side), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(line, lineWidth: 1))
                .padding(3)
                .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).strokeBorder(selected ? Color.dsFg : .clear, lineWidth: 2))
                VStack(alignment: .leading, spacing: 1) {
                    Text(theme.name).font(.system(size: 12.5, weight: .medium)).foregroundStyle(Color.dsFg).lineLimit(1)
                    if let warning = theme.warning {
                        Label(warning, systemImage: "exclamationmark.triangle").font(.system(size: 11.5)).foregroundStyle(Color.dsFg2)
                            .labelStyle(.titleAndIcon).lineLimit(2)
                    } else {
                        Text(theme.note).font(.system(size: 11.5)).foregroundStyle(Color.dsFg2).lineLimit(2)
                    }
                }
                .padding(.horizontal, 3)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(theme.name)
        .accessibilityHint(theme.note)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func color(_ c: RGBA) -> Color { Color(nsColor: c.ns) }

    private func bar(_ c: RGBA, _ fraction: CGFloat) -> some View {
        GeometryReader { g in Capsule().fill(color(c)).frame(width: g.size.width * fraction, height: 4) }.frame(height: 4)
    }
}

/// One colour for what waits for you; the first is the theme's own.
private struct WaitingSwatch: View {
    let color: WaitingColor
    let theme: Theme
    let dark: Bool
    let selected: Bool
    let action: () -> Void

    var body: some View {
        let fill = color.color ?? theme.palette(dark: dark).waiting
        Button(action: action) {
            Circle().fill(Color(nsColor: fill.ns))
                .overlay(Circle().strokeBorder(Color.black.opacity(0.12), lineWidth: 1))
                .frame(width: 20, height: 20)
                .padding(3)
                .overlay(Circle().strokeBorder(selected ? Color.dsFg : .clear, lineWidth: 2))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .help(color == .theme ? "\(color.title) (\(theme.name))" : color.title)
        .accessibilityLabel(color == .theme ? "\(theme.name)’s colour" : color.title)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A conversation as the chosen look draws it: a waiting row in the sidebar, your message, an answer with code and a
/// link, and a command waiting in the composer, with the caret.
private struct AppearancePreview: View {
    var body: some View {
        let size = 14 * DS.textScale
        VStack(alignment: .leading, spacing: 0) {
            CardTitle("Preview")
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    WaitingDot(size: 8)
                    Text("Fix CI").font(.system(size: 12.5))
                    Spacer()
                    Text("waiting").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                }
                .padding(.horizontal, 8).padding(.vertical, 6)
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Spacer(minLength: 40)
                        Text("Why does the build fail on CI?").font(.system(size: size))
                            .padding(.horizontal, 12).padding(.vertical, 6)
                            .background(Color.dsBubble, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Read 2 files, ran 1 command ›").font(.system(size: 12)).foregroundStyle(Color.dsFg3)
                        (Text("The tests run before the engine is built. I moved ")
                            + Text("pnpm test").font(.system(size: size - 1, design: .monospaced))
                            + Text(" after ") + Text("Build engine").bold() + Text(" in ")
                            + Text("ci.yml").foregroundStyle(Color.dsLink) + Text("."))
                            .font(.system(size: size)).lineSpacing(3)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    tray
                }
                .foregroundStyle(Color.dsFg)
                .padding(.horizontal, 16).padding(.vertical, 14)
                .background(Color.dsWin, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
            }
            .padding(6)
            .background(Color.dsSide, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 0.5))
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Preview of a conversation in this look")
    }

    private var tray: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    WaitingDot(size: 8)
                    Text("Run a command?").font(.system(size: 12.5, weight: .semibold))
                    Text("pnpm build").font(.system(size: 12, design: .monospaced)).foregroundStyle(Color.dsWaitingText)
                }
                HStack(spacing: 12) {
                    Spacer()
                    Text("Deny").font(.system(size: 12.5)).foregroundStyle(Color.dsWaitingText)
                    Text("Allow ⌘↩").font(.system(size: 12.5, weight: .medium)).foregroundStyle(Color.dsInvFg)
                        .padding(.horizontal, 11).padding(.vertical, 3)
                        .background(Color.dsInv, in: RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous))
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
            .background(Color.dsWaitingTint)
            .overlay(alignment: .bottom) { Rectangle().fill(Color.dsWaitingLine).frame(height: 1) }
            HStack(spacing: 1) {
                Text("Or tell it what to do instead").font(.system(size: 12.5))
                Rectangle().fill(Color.dsLink).frame(width: 2, height: 15)
            }
            .padding(.horizontal, 12).padding(.vertical, 9)
        }
        .background(Color.dsCard)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.dsLine, lineWidth: 1))
    }
}

/// A file in the Themes folder that isn't a theme yet: what's wrong, and a way to fix it.
private struct BrokenThemeTile: View {
    let file: URL
    let problem: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            VStack(alignment: .leading, spacing: 4) {
                Image(systemName: "exclamationmark.circle").font(.system(size: 14)).foregroundStyle(Color.dsFg2)
                Text(problem).font(.system(size: 11.5)).foregroundStyle(Color.dsFg2).lineLimit(3).fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 10)
            .frame(maxWidth: .infinity, minHeight: 84, maxHeight: 84, alignment: .leading)
            .background(Color.dsChip, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .padding(3)
            VStack(alignment: .leading, spacing: 1) {
                Text(file.lastPathComponent).font(.system(size: 12.5, weight: .medium)).lineLimit(1)
                Button(Editor.preferred.map { "Open in \($0.name)" } ?? "Open") {
                    if let editor = Editor.preferred { editor.open(file.path) } else { NSWorkspace.shared.open(file) }
                }
                .buttonStyle(.plain).font(.system(size: 11.5)).foregroundStyle(Color.dsLink)
            }
            .padding(.horizontal, 3)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(file.lastPathComponent): \(problem)")
    }
}

/// Starts a theme of yours from the one you're using.
private struct NewThemeTile: View {
    let from: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(Color.dsFg3, style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
                    .overlay { Image(systemName: "plus").font(.system(size: 16)).foregroundStyle(Color.dsFg2) }
                    .frame(height: 84)
                    .padding(3)
                VStack(alignment: .leading, spacing: 1) {
                    Text("New theme…").font(.system(size: 12.5, weight: .medium)).foregroundStyle(Color.dsFg)
                    Text("A copy of \(from) to edit").font(.system(size: 11.5)).foregroundStyle(Color.dsFg2).lineLimit(2)
                }
                .padding(.horizontal, 3)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Makes a copy of \(from) in your Themes folder and opens it in your editor")
    }
}

/// The Themes folder: watched from launch, so a file saved there changes Piopio at once (`Look.reloadYours`).
@MainActor
enum ThemesFolder {
    private static var stream: FSEventStreamRef?

    static func watch() {
        guard stream == nil else { return }
        let folder = ThemeFile.folder
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        var context = FSEventStreamContext()
        let callback: FSEventStreamCallback = { _, _, _, _, _, _ in
            MainActor.assumeIsolated { Look.shared.reloadYours() }
        }
        let flags = FSEventStreamCreateFlags(kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagNoDefer)
        guard let made = FSEventStreamCreate(nil, callback, &context, [folder.path] as CFArray,
                                             FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.3, flags) else { return }
        FSEventStreamSetDispatchQueue(made, .main)
        FSEventStreamStart(made)
        stream = made
    }

    static func reveal() {
        let folder = ThemeFile.folder
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        NSWorkspace.shared.open(folder)
    }
}
