import Testing
@testable import PiopioKit

@Test func aLongCommandReadsAsItsSteps() {
    let command = "mkdir -p data/raw && curl -sL https://example.org/m.zip -o data/raw/m.zip; unzip -o data/raw/m.zip || echo 'no && yes; ok' | tee log"
    #expect(CommandStep.steps(in: command) == [
        CommandStep(joiner: "", text: "mkdir -p data/raw"),
        CommandStep(joiner: "&&", text: "curl -sL https://example.org/m.zip -o data/raw/m.zip"),
        CommandStep(joiner: ";", text: "unzip -o data/raw/m.zip"),
        CommandStep(joiner: "||", text: "echo 'no && yes; ok' | tee log"),
    ])
}

@Test func aCommandItCantSplitForSureIsShownAsWritten() {
    let pad = String(repeating: "x", count: 60)
    for command in [
        "cd web && ls", // short
        "echo \(pad)", // one step
        "echo \(pad) &&\nls", // its own lines
        "for f in a b; do echo \(pad); done",
        "(cd web && ls) && echo \(pad)",
        "V=$(cat a; cat b) && echo \(pad)",
        "echo 'open && \(pad)",
        "cat <<EOF && echo \(pad)",
        "echo \(pad);",
    ] { #expect(CommandStep.steps(in: command) == nil, "\(command)") }
    #expect(CommandStep.steps(in: #"echo a\;b "c \" && d" && echo \#(pad)"#)?.map(\.text) == [#"echo a\;b "c \" && d""#, "echo \(pad)"])
}
