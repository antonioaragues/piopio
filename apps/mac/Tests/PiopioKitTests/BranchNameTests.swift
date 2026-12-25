import Testing
@testable import PiopioKit

@Test func aBranchNameSaysWhyItCannotBeCreated() {
    let have = ["main", "fix/times"]
    for name in ["map", "piopio/anade-mapa-horas", "fix/map", "v1.2", "año"] { #expect(BranchName.problem(name, existing: have) == nil, "\(name)") }
    #expect(BranchName.problem("", existing: have) == "Write a name, or use the suggested one")
    #expect(BranchName.problem("my map", existing: have) == "A branch name can't have spaces")
    #expect(BranchName.problem("Main", existing: have) == "main already exists")
    #expect(BranchName.problem("fix", existing: have) == "Git can't have it beside fix/times")
    #expect(BranchName.problem("main/map", existing: have) == "Git can't have it beside main")
    for name in ["-x", "a..b", "a:b", "a\\b", "a/", "/a", "a//b", "a.lock", "a.lock/b", ".a", "a.", "@", "a@{b"] { #expect(BranchName.problem(name, existing: have) == "Git doesn't allow that name", "\(name)") }
}
