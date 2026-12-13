import Testing
@testable import PiopioKit

@Test func tipsShowOnlyForNewUsersAndUntilHidden() {
    #expect(FirstRunTipsState().next([.processLine]) == nil)
    var tips = FirstRunTipsState(active: true)
    #expect(tips.next([.processLine]) == .processLine)
    tips.off = true
    #expect(tips.next([.processLine]) == nil)
    #expect(!tips.showing)
}

@Test func tipsComeOneAtATimeWhatWaitsOnYouFirst() {
    var tips = FirstRunTipsState(active: true)
    #expect(tips.next([.sidebar, .processLine, .approval]) == .approval)
    tips.seen.insert(.approval)
    #expect(tips.next([.sidebar, .processLine, .approval]) == .processLine)
    #expect(tips.next([]) == nil)
    tips.seen.formUnion([.processLine, .modes, .sidebar])
    #expect(tips.finished && !tips.showing)
    #expect(tips.next(Set(FirstRunTip.allCases)) == nil)
}

@Test func seenTipsRoundTripTheirStoredForm() {
    let tips = FirstRunTipsState(active: true, off: false, stored: "sidebar,approval,nonsense")
    #expect(tips.seen == [.approval, .sidebar])
    #expect(tips.storedSeen == "approval,sidebar")
    #expect(FirstRunTipsState(active: true, off: false, stored: nil).seen.isEmpty)
}
