import CoreGraphics
import Foundation
import Testing
@testable import PiopioComputer

private let window = CGRect(x: 100, y: 50, width: 800, height: 600)
private func n(_ role: String, _ title: String = "", value: String? = nil, subrole: String? = nil, frame: CGRect? = CGRect(x: 120, y: 80, width: 80, height: 20), children: [ComputerNode] = []) -> ComputerNode {
    ComputerNode(role: role, subrole: subrole, title: title, value: value, frame: frame, children: children, key: AnyHashable(UUID()))
}

@Test func theMapNamesControlsWithRefsAndPoints() {
    let tree = n("AXWindow", "Export", frame: window, children: [
        n("AXButton", "Export…", frame: CGRect(x: 600, y: 600, width: 100, height: 24)),
        n("AXTextField", "Name", value: "Q3"),
        n("AXGroup", children: [n("AXCheckBox", "Gift wrap", value: "1")]),
        n("AXStaticText", value: "Choose where to save"),
    ])
    let refs = ComputerRefs()
    let map = ComputerMap.render(tree, window: window, refs: refs)
    #expect(map.lines == [
        "[x1] window \"Export\" @(400,300)",
        "  [b1] button \"Export…\" @(550,562)",
        "  [t1] text field \"Name\" value=\"Q3\" @(60,40)",
        "  [c1] checkbox \"Gift wrap\" value=\"1\" @(60,40)",
        "  [s1] text value=\"Choose where to save\" @(60,40)",
    ])
    // The same element keeps its ref on the next read.
    #expect(ComputerMap.render(tree, window: window, refs: refs).lines == map.lines)
}

@Test func aSecureFieldShowsItIsThereButNeverItsValue() {
    var secret = n("AXTextField", "Password", subrole: "AXSecureTextField")
    // Even a value that reached the node by mistake isn't printed.
    secret.value = "hunter2"
    let map = ComputerMap.render(n("AXWindow", frame: window, children: [secret]), window: window, refs: ComputerRefs())
    #expect(map.lines.joined().contains("secure field \"Password\""))
    #expect(!map.lines.joined().contains("hunter2"))
    #expect(ComputerMap.find("hunter2", in: [secret], window: window, refs: ComputerRefs()).isEmpty)
    #expect(ComputerMap.secureFrames(secret, window: window, pixelScale: 2) == [CGRect(x: 40, y: 60, width: 160, height: 40)])
}

@Test func theMapLeavesOutWhatIsntInTheWindowAndCountsWhatItCut() {
    let outside = n("AXButton", "Far away", frame: CGRect(x: 2000, y: 2000, width: 10, height: 10))
    let many = (0..<5).map { n("AXButton", "B\($0)") }
    let map = ComputerMap.render(n("AXWindow", frame: window, children: [outside] + many), window: window, refs: ComputerRefs(), limit: 3)
    #expect(!map.lines.joined().contains("Far away"))
    #expect(map.lines.count == 3)
    #expect(map.hidden == 2)
}

@Test func findMatchesLabelsAndValuesIgnoringCaseAndAccents() {
    let tree = n("AXWindow", frame: window, children: [n("AXButton", "Exportar Canción"), n("AXTextField", "Name", value: "Q3 report")])
    let refs = ComputerRefs()
    #expect(ComputerMap.find("cancion", in: [tree], window: window, refs: refs).count == 1)
    #expect(ComputerMap.find("REPORT", in: [tree], window: window, refs: refs).first?.contains("value=\"Q3 report\"") == true)
    #expect(ComputerMap.contains("q3", in: [tree]))
    #expect(!ComputerMap.contains("missing", in: [tree]))
}

@Test func picturesAreAtMost1280Wide() {
    #expect(ComputerMap.scale(for: CGRect(x: 0, y: 0, width: 2560, height: 1600)) == 0.5)
    #expect(ComputerMap.scale(for: CGRect(x: 0, y: 0, width: 800, height: 600)) == 1)
}

/// The app's own check of the engine's grants (docs/spec/23 §4.4).
@Test func theGateDoesNoMoreThanTheLevelsAllow() {
    func check(_ need: ComputerGate.Need, _ level: String?, approved: String? = nil, id: String = "com.example.app") -> ComputerGate.Answer {
        ComputerGate.check(id, name: "App", need: need, levels: level.map { [id: $0] } ?? [:], never: ["com.apple.keychainaccess"], approved: approved, ownBundle: "app.piopio")
    }
    #expect(check(.see, nil) == .needs(.see))
    #expect(check(.see, "see") == .allowed)
    #expect(check(.use, "see") == .needs(.use))
    #expect(check(.use, "use") == .allowed)
    #expect(check(.use, "ask") == .needs(.each))
    #expect(check(.use, "ask", approved: "com.example.app") == .allowed)
    // An agent's owner said yes to this one call: it goes through whatever it needed (docs/spec/23 U4).
    #expect(check(.see, nil, approved: "com.example.app") == .allowed)
    #expect(check(.full, "see", approved: "com.example.app") == .allowed)
    #expect(check(.away, "use") == .needs(.away))
    #expect(check(.full, "use") == .needs(.full))
    #expect(check(.full, "full") == .allowed)
    if case .refused = check(.see, "blocked") {} else { Issue.record("blocked should refuse") }
    if case .refused = check(.see, "use", id: "com.apple.keychainaccess") {} else { Issue.record("never list should refuse") }
    if case .refused = check(.see, "use", id: "app.piopio") {} else { Issue.record("Piopio itself should refuse") }
}

/// A long text shows its start and its end, so a change at the end of a note shows as a change (the Notes test, 2026-12-12).
@Test func aLongValueShowsBothEndsAndItsLength() {
    let note = "Piopio test\nMadrid, Saturday: clear and cold, 2 °C rising to 13 °C.\nNo rain expected today at all.\nCold again overnight."
    let line = ComputerMap.line(n("AXTextArea", value: note), ref: "t1", window: window, depth: 0)
    #expect(line.contains("value=\"Piopio test ⏎ Madrid"))
    #expect(line.contains("Cold again overnight.\" (\(note.count) characters, 4 lines)"))
    let longer = ComputerMap.line(n("AXTextArea", value: note + " More."), ref: "t1", window: window, depth: 0)
    #expect(longer != line)
}
