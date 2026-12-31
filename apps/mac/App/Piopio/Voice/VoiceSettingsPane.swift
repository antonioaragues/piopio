import AVFoundation
import PiopioKit
import Speech
import SwiftUI

/// Settings › Voice (docs/spec/42 §3, docs/design/voice §6): the language, Tidy, Send when I let go, the keys and your
/// words. Kept on this Mac (`VoiceSettings`).
struct VoicePane: View {
    @AppStorage(VoiceSettings.languageKey) private var language = VoiceSettings.systemLanguage
    @AppStorage(VoiceSettings.otherLanguageKey) private var other = ""
    @AppStorage(VoiceSettings.tidyKey) private var tidy = true
    @AppStorage(VoiceSettings.sendOnReleaseKey) private var sendOnRelease = false
    @AppStorage(VoiceSettings.holdQuickChatKey) private var holdQuickChat = true
    @State private var words = VoiceSettings.words
    @State private var newWord = ""
    @State private var supported: [String] = []
    @State private var installed: Set<String> = []

    var body: some View {
        SettingsHeader(title: "Voice", summary: "Dictate in any message box. Heard on this Mac; the audio isn't kept.")
        CardTitle("Dictation")
        ListCard {
            SettingRow(title: "Language", subtitle: "The one each dictation starts in. You can switch from the box.") {
                languagePicker($language, allowNone: false)
            }
            SettingRow(title: "Also", subtitle: "Offered in the box's language menu.") {
                languagePicker($other, allowNone: true)
            }
            ToggleRow(title: "Tidy what I say",
                      subtitle: Tidy.available
                        ? "Takes out filler words, fixes punctuation and writes file names as code. It never changes what you said."
                        : "Needs Apple Intelligence (System Settings › Apple Intelligence & Siri). Until then, the transcriber's punctuation stands.",
                      isOn: $tidy)
            ToggleRow(title: "Send when I let go", subtitle: "Holding the microphone and letting go sends at once, without reading it first.",
                      last: true, isOn: $sendOnRelease)
        }
        .padding(.bottom, 20)
        CardTitle("Keys")
        ListCard {
            SettingRow(title: "Dictate", subtitle: "Starts and stops in the box you're in. Holding the microphone talks while held.") {
                Text("⌥⌘D").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.dsFg2)
                    .padding(.horizontal, 8).frame(height: 22).background(Color.dsChip, in: Capsule())
            }
            ToggleRow(title: "Hold the Quick Chat key to dictate", subtitle: "Holding \(QuickChatShortcut.current == .off ? "it" : QuickChatShortcut.current.label) opens Quick Chat already listening; letting go stops.",
                      last: true, isOn: $holdQuickChat)
        }
        .padding(.bottom, 20)
        CardTitle("Words", detail: "Piopio already passes the project's files, your agents and the model.")
        ListCard {
            VStack(alignment: .leading, spacing: 10) {
                if !words.isEmpty {
                    FlowRow(words) { word in
                        HStack(spacing: 4) {
                            Text(word).font(.system(size: 12))
                            Button { remove(word) } label: { Image(systemName: "xmark").font(.system(size: 8, weight: .bold)) }
                                .buttonStyle(.plain).foregroundStyle(Color.dsFg3).accessibilityLabel("Remove \(word)")
                        }
                        .padding(.horizontal, 9).frame(height: 22).background(Color.dsChip, in: Capsule())
                    }
                }
                HStack {
                    TextField("A word or name it should know, such as pi-durable", text: $newWord).textFieldStyle(.plain)
                        .font(.system(size: 13)).onSubmit(add)
                    Button("Add", action: add).buttonStyle(PillStyle(compact: true)).disabled(newWord.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
        }
        Text(footer).font(.system(size: 12)).foregroundStyle(Color.dsFg3).padding(.top, 8)
            .task { await loadLanguages() }
    }

    private var footer: String {
        let mic: String = switch Dictation.microphoneStatus {
        case .authorized: "allowed"
        case .denied, .restricted: "off (System Settings › Privacy & Security › Microphone)"
        default: "asked the first time you dictate"
        }
        let ready = VoiceSettings.languages.filter { id in installed.contains { $0.hasPrefix(String(id.prefix(5))) } }
        let languages = ready.isEmpty ? "" : " · \(ready.map(VoiceSettings.name).joined(separator: " and ")) ready on this Mac"
        return "Microphone: \(mic)\(languages)"
    }

    private func languagePicker(_ selection: Binding<String>, allowNone: Bool) -> some View {
        Picker("", selection: selection) {
            if allowNone { Text("None").tag("") }
            ForEach(options(including: selection.wrappedValue), id: \.self) { Text(VoiceSettings.name($0)).tag($0) }
        }
        .labelsHidden().fixedSize()
    }

    /// The languages Apple's dictation has on this Mac's macOS, by name, with the one chosen even if it isn't listed.
    private func options(including current: String) -> [String] {
        var list = supported
        if !current.isEmpty, !list.contains(current) { list.append(current) }
        return list.sorted { VoiceSettings.name($0) < VoiceSettings.name($1) }
    }

    private func loadLanguages() async {
        supported = await DictationTranscriber.supportedLocales.map(\.identifier)
        installed = Set(await DictationTranscriber.installedLocales.map(\.identifier))
        // The Mac's own locale (es_ES@rg=…) as the transcriber names it, so the picker shows it selected.
        if let match = await DictationTranscriber.supportedLocale(equivalentTo: Locale(identifier: language)), match.identifier != language {
            language = match.identifier
        }
    }

    private func add() {
        let word = newWord.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !word.isEmpty, !words.contains(where: { $0.caseInsensitiveCompare(word) == .orderedSame }) else { newWord = ""; return }
        words.append(word)
        VoiceSettings.words = words
        newWord = ""
    }

    private func remove(_ word: String) {
        words.removeAll { $0 == word }
        VoiceSettings.words = words
    }
}

/// Chips that wrap onto as many lines as they need.
private struct FlowRow<Item: Hashable, Content: View>: View {
    let items: [Item]
    let content: (Item) -> Content
    init(_ items: [Item], @ViewBuilder content: @escaping (Item) -> Content) { self.items = items; self.content = content }

    var body: some View {
        FlowLayout(spacing: 6) { ForEach(items, id: \.self) { content($0) } }
    }
}
