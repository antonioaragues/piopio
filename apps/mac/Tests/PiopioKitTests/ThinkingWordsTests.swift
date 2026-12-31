import Testing
@testable import PiopioKit

// The composer's Thinking follows the model (docs/design/model-picker A2).

private let claude = ["low", "medium", "high", "xhigh", "max"]
private let pi = ["off", "minimal", "low", "medium", "high"]

@Test func levelsReadAsWords() {
    #expect(claude.compactMap(ThinkingWords.title) == ["Low", "Medium", "High", "Extra high", "Max"])
    #expect(ThinkingWords.title("off") == "Off")
    #expect(ThinkingWords.title(nil) == nil)
    #expect(ThinkingWords.title("default") == nil)
    // An agent's own level, unknown to Piopio, keeps its name.
    #expect(ThinkingWords.title("turbo") == "Turbo")
}

@Test func theEndsOfTheListSayWhatTheyMean() {
    #expect(ThinkingWords.hint("low", in: claude) == "quickest")
    #expect(ThinkingWords.hint("max", in: claude) == "slowest, most thorough")
    #expect(ThinkingWords.hint("off", in: pi) == "answers straight away")
    #expect(ThinkingWords.hint("medium", in: claude) == nil)
    #expect(ThinkingWords.hint("low", in: ["low", "high"]) == nil)
}

@Test func aLevelTheModelLacksBecomesTheNearestItHas() {
    // From pi's Off to Claude Code, which has none: the next one up.
    #expect(ThinkingWords.clamp("off", to: claude) == "low")
    // From Claude Code's Max to a pi model: the next one down.
    #expect(ThinkingWords.clamp("max", to: pi) == "high")
    #expect(ThinkingWords.clamp("medium", to: claude) == "medium")
    #expect(ThinkingWords.clamp("default", to: claude) == nil)
    #expect(ThinkingWords.clamp("high", to: []) == nil)
}

@Test func commandTMovesUpAndWrapsAround() {
    #expect(ThinkingWords.next(after: "medium", in: claude) == "high")
    #expect(ThinkingWords.next(after: "max", in: claude) == "low")
    #expect(ThinkingWords.next(after: nil, in: claude) == "low")
    #expect(ThinkingWords.next(after: "off", in: claude) == "medium")
    #expect(ThinkingWords.next(after: "low", in: []) == nil)
}
