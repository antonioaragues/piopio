import Foundation
import FoundationModels
import PiopioKit

/// Settings › Voice (docs/spec/42 §3, §5), kept on this Mac: they're about your voice and this Mac's microphone, not a
/// conversation's work, so they don't go to the engine.
enum VoiceSettings {
    static let languageKey = "voice.language"
    static let otherLanguageKey = "voice.otherLanguage"
    static let tidyKey = "voice.tidy"
    static let sendOnReleaseKey = "voice.sendOnRelease"
    static let holdQuickChatKey = "voice.holdQuickChat"
    static let wordsKey = "voice.words"
    static let introSeenKey = "voice.introSeen"
    private static let byConversationKey = "voice.languageByConversation"

    private static var defaults: UserDefaults { .standard }

    /// The language each dictation starts in: yours, or the first of the Mac's preferred languages. Not
    /// `Locale.current`, which follows the app's own localization (English) and would hear a Spanish Mac in English.
    static var language: String {
        defaults.string(forKey: languageKey) ?? systemLanguage
    }
    static var systemLanguage: String { Locale.preferredLanguages.first ?? Locale.current.identifier }
    /// The second language offered in the box's menu, if you picked one.
    static var otherLanguage: String? {
        defaults.string(forKey: otherLanguageKey).flatMap { $0.isEmpty ? nil : $0 }
    }
    static var tidy: Bool { defaults.object(forKey: tidyKey) as? Bool ?? true }
    static var sendOnRelease: Bool { defaults.bool(forKey: sendOnReleaseKey) }
    static var holdQuickChat: Bool { defaults.object(forKey: holdQuickChatKey) as? Bool ?? true }
    static var words: [String] {
        get { defaults.stringArray(forKey: wordsKey) ?? [] }
        set { defaults.set(newValue, forKey: wordsKey) }
    }
    static var introSeen: Bool {
        get { defaults.bool(forKey: introSeenKey) }
        set { defaults.set(newValue, forKey: introSeenKey) }
    }

    /// The languages the box's menu offers, yours first.
    static var languages: [String] {
        var list = [language]
        if let other = otherLanguage, other != language { list.append(other) }
        return list
    }

    /// The language a conversation was last dictated in (kept per conversation, §5), else yours.
    static func language(for conversation: String?) -> String {
        guard let conversation, let map = defaults.dictionary(forKey: byConversationKey) as? [String: String],
              let id = map[conversation] else { return language }
        return id
    }

    static func setLanguage(_ id: String, for conversation: String?) {
        guard let conversation else { return }
        var map = defaults.dictionary(forKey: byConversationKey) as? [String: String] ?? [:]
        map[conversation] = id == language ? nil : id
        defaults.set(map, forKey: byConversationKey)
    }

    static func name(_ id: String) -> String {
        Locale.current.localizedString(forIdentifier: id) ?? id
    }
}

/// Tidy (docs/spec/42 §5, VO7): Apple's on-device model takes out fillers and fixes punctuation, and the result is kept
/// only if it says the same words. Without Apple Intelligence it doesn't run, and the transcriber's punctuation stands.
enum Tidy {
    static var available: Bool { SystemLanguageModel.default.isAvailable }

    static func run(_ raw: String) async -> String? {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard VoiceSettings.tidy, available, text.split(separator: " ").count >= 3 else { return nil }
        let answer = await withTaskGroup(of: String?.self) { group in
            group.addTask {
                let session = LanguageModelSession(model: .default, instructions: DictationText.tidyInstructions)
                return try? await session.respond(to: text, options: GenerationOptions(temperature: 0)).content
            }
            // Never keep the box waiting long: the words as heard are fine.
            group.addTask { try? await Task.sleep(for: .seconds(4)); return nil }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
        guard var tidied = answer?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        if tidied.count > 2, let f = tidied.first, let l = tidied.last, "\"«“".contains(f), "\"»”".contains(l) {
            tidied = String(tidied.dropFirst().dropLast())
        }
        return DictationText.tidyIsFaithful(raw: text, tidied: tidied) ? tidied : nil
    }
}
