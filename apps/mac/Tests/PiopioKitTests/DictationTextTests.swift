import Testing
@testable import PiopioKit

@Test func vocabularyPutsYourWordsFirstWithoutRepeats() {
    let list = DictationText.vocabulary(words: ["pi-durable", "Piopio"], agents: ["Contable", "piopio"], people: ["Marta"],
                                        files: ["sessions.ts", "x", "Marta"], models: ["Opus 5.5"])
    #expect(list == ["pi-durable", "Piopio", "Contable", "Marta", "sessions.ts", "Opus 5.5"])
    #expect(DictationText.vocabulary(words: ["a1", "b2", "c3"], agents: [], people: [], files: [], models: [], limit: 2) == ["a1", "b2"])
}

@Test func projectNamesLeaveOutHiddenAndBuildFolders() {
    #expect(DictationText.projectNames(["src", ".git", "node_modules", "README.md", "dist"]) == ["README.md", "src"])
}

@Test func spokenFileNamesBecomeFilesOnlyWhenTheyExist() {
    let files = ["packages/engine/src/sessions.ts", "Composer.swift", "README.md"]
    #expect(DictationText.joinSpokenFiles("Arregla el bug en sessions punto ts, el token caduca", files: files)
        == "Arregla el bug en sessions.ts, el token caduca")
    #expect(DictationText.joinSpokenFiles("mira composer punto swift", files: files) == "mira Composer.swift")
    #expect(DictationText.joinSpokenFiles("open readme dot md.", files: files) == "open README.md.")
    // Not a file in the project: the words stay.
    #expect(DictationText.joinSpokenFiles("guárdalo en notas punto txt", files: files) == "guárdalo en notas punto txt")
    #expect(DictationText.joinSpokenFiles("punto final", files: files) == "punto final")
    #expect(DictationText.joinSpokenFiles("(sessions punto ts)", files: files) == "(sessions.ts)")
}

@Test func dictatedTextGetsASpaceOnlyAfterAWord() {
    #expect(DictationText.lead(before: nil) == "")
    #expect(DictationText.lead(before: " ") == "")
    #expect(DictationText.lead(before: "\n") == "")
    #expect(DictationText.lead(before: "a") == " ")
    #expect(DictationText.lead(before: ",") == " ")
}

@Test func tidyMayFixPunctuationButNotMeaning() {
    let raw = "eh arregla el bug del oauth en sessions punto ts el token caduca antes de tiempo"
    #expect(DictationText.tidyIsFaithful(raw: raw, tidied: "Arregla el bug del OAuth en sessions.ts: el token caduca antes de tiempo."))
    // A summary or an answer is refused.
    #expect(!DictationText.tidyIsFaithful(raw: raw, tidied: "Fix the OAuth token expiry bug."))
    #expect(!DictationText.tidyIsFaithful(raw: raw, tidied: ""))
    #expect(!DictationText.tidyIsFaithful(raw: "hola", tidied: "Hola, ¿en qué puedo ayudarte hoy con tu proyecto?"))
    #expect(DictationText.tidyIsFaithful(raw: "o sea mira el test", tidied: "Mira el test."))
}

@Test func languagesShowAsTwoLetters() {
    #expect(DictationText.shortName("es_ES") == "ES")
    #expect(DictationText.shortName("en-US") == "EN")
}
