import Testing
@testable import PiopioKit

@Test func onboardingOffersWhatYouPickedFirst() {
    #expect(OnboardingStart.offered(for: [], briefing: true) == [.explain, .documents, .think])
    #expect(OnboardingStart.offered(for: [.watching, .writing], briefing: true) == [.think, .briefing, .explain])
    // No model an agent can run on: no briefing, even when it goes with your pick.
    #expect(OnboardingStart.offered(for: [.watching], briefing: false) == [.explain, .documents, .think])
}

@Test func onboardingNamesPlansByWhatYouPayFor() {
    #expect(OnboardingPlan.title(name: "Claude Code", billing: "Claude Max plan") == "Claude Max")
    #expect(OnboardingPlan.line(name: "Claude Code", billing: "Claude Max plan") == "Through Claude Code · no extra cost")
    // An API key in Claude Code costs money: it never says "no extra cost".
    #expect(OnboardingPlan.title(name: "Claude Code", billing: "Anthropic API") == "Claude Code")
    #expect(OnboardingPlan.line(name: "Claude Code", billing: "Anthropic API") == "Billed to your Anthropic API")
    #expect(OnboardingPlan.line(name: "Codex", billing: nil) == "Signed in on this Mac")
}

@Test func onboardingHeadlineSaysOnlyWhatsTrue() {
    #expect(OnboardingPlan.headline(plan: true, localOnly: false).hasPrefix("You already pay"))
    #expect(OnboardingPlan.headline(plan: false, localOnly: true).contains("on this Mac"))
    #expect(!OnboardingPlan.headline(plan: false, localOnly: false).contains("pay"))
}

@Test func pastedKeysAreToldApartByTheirPrefix() {
    #expect(ProviderKey.provider(for: "sk-or-v1-abc")?.id == "openrouter")
    #expect(ProviderKey.provider(for: "sk-ant-api03-abc")?.id == "anthropic")
    #expect(ProviderKey.provider(for: "AIzaSyabc")?.id == "google")
    #expect(ProviderKey.provider(for: "sk-proj-abc")?.id == "openai-api")
    // Made up, and in pieces: whole, GitHub takes it for a real key and refuses the push.
    #expect(ProviderKey.provider(for: "sk-abc" + "T3Blbk" + "FJdef")?.id == "openai-api")
    // Others use sk- too: not guessed.
    #expect(ProviderKey.provider(for: "sk-0123456789abcdef") == nil)
    #expect(ProviderKey.provider(for: "gsk_abc") == nil)
}

@Test func onboardingFactsSayWhoToldThemAndCountOnce() {
    let note = OnboardingFact(id: "a", text: "Uses pnpm", from: .claudeCode)
    #expect(OnboardingFact.line(for: [note]).hasPrefix("Claude Code has notes about you"))
    let new = OnboardingFact.new(["uses pnpm", "Learns the piano", "Learns the piano"], from: .chatgpt, besides: [note])
    #expect(new.map(\.text) == ["Learns the piano"])
    #expect(OnboardingFact.line(for: new).hasPrefix("This is what ChatGPT told me. "))
    #expect(OnboardingFact.line(for: new + [note]).hasPrefix("This is what ChatGPT told me, and Claude Code’s notes"))
}
