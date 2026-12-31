import PiopioKit
import Testing

@Test func aGitDiffReadsAsFilesOfLines() {
    let raw = """
    diff --git a/Sources/A.swift b/Sources/A.swift
    index 1111..2222 100644
    --- a/Sources/A.swift
    +++ b/Sources/A.swift
    @@ -1,3 +1,3 @@
     let a = 1
    --- a heading the change removed
    +++ one it added
     let b = 2
    diff --git a/new.txt b/new.txt
    new file mode 100644
    --- /dev/null
    +++ b/new.txt
    @@ -0,0 +1,1 @@
    +hello
    """
    let files = GitDiff.parse(raw)
    #expect(files.map(\.path) == ["Sources/A.swift", "new.txt"])
    #expect(files[0].added == 1 && files[0].removed == 1)
    #expect(files[0].lines.map(\.kind) == [.hunk, .context, .remove, .add, .context])
    #expect(files[1].added == 1 && files[1].removed == 0)
    #expect(GitDiff.parse("").isEmpty)
}
