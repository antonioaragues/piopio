import AppKit
import Testing
import WebKit
@testable import PiopioKit
@testable import PiopioTranscript

// Comments on what you see (docs/spec/71 C1): the layer in the page, the message read back, what the tray counts.

/// As the engine writes it (packages/engine/test/comments.test.ts).
private let sent = """
3 comments on «Settings · B» (/p/docs/design/settings/b.html):

[c1] on h1.title «Settings» (heading): «smaller, and not bold»
     font: 600 22px; margin: 0 0 16px
     <h1 class="title">Settings</h1>
     crop: c1.jpg
[c2] on an area 412×120 px, starting in section#accounts: «this is too much: one row (each)»
[c3] your reply, in the thread of c3 (button.primary «Save» (button); you asked «Left or right?»): «right»

Also: «and keep it under 800 px»

To change it, edit /p/docs/design/settings/b.html. Then answer each one with comments_reply (its id, done, question or not_done, and a sentence).
"""

@Test func aCommentMessageReadsAsWhatYouWroteOnEachPin() throws {
    let (title, rows) = try #require(CommentMessage.parse(sent))
    #expect(title == "Settings · B")
    #expect(rows == [
        .init(n: 1, text: "smaller, and not bold", reply: false),
        .init(n: 2, text: "this is too much: one row (each)", reply: false),
        .init(n: 3, text: "right", reply: true),
    ])
    #expect(CommentMessage.summary(sent) == "3 comments on Settings · B\n1 · smaller, and not bold\n2 · this is too much: one row (each)\n3 · reply: right")
    // Anything else stays as written.
    #expect(CommentMessage.parse("3 comments on the plan, please") == nil)
    #expect(CommentMessage.parse("2 comments on «X» (y):\n\n[c1] on a: «b»") == nil)
}

@Test func aCropHasRoomAroundItsSpotAndStaysInTheView() {
    let size = CGSize(width: 500, height: 700)
    // A point gets 120 × 80 around it, then 24 more on each side.
    #expect(CommentLayer.cropRect(around: .zero, point: CGPoint(x: 200, y: 300), in: size) == CGRect(x: 116, y: 236, width: 168, height: 128))
    // A small element gets at least 168 × 128 around its point; near an edge it's cut at the view.
    #expect(CommentLayer.cropRect(around: CGRect(x: 0, y: 0, width: 40, height: 20), point: .zero, in: size) == CGRect(x: 0, y: 0, width: 84, height: 64))
    #expect(CommentLayer.cropRect(around: CGRect(x: 200, y: 300, width: 23, height: 3), point: CGPoint(x: 210, y: 301), in: size) == CGRect(x: 126, y: 237, width: 168, height: 128))
    // A tall element: at most 400 high, around the point.
    let tall = CommentLayer.cropRect(around: CGRect(x: 10, y: 0, width: 300, height: 1000), point: CGPoint(x: 100, y: 500), in: CGSize(width: 500, height: 2000))
    #expect(tall.height == 400 && tall.minY == 300)
}

@Test func theTrayCountsWhatsOpenDoneAndWaitingForYou() {
    let surface = CommentSurface(kind: .file, key: "/a.html", title: "a.html", path: "/a.html")
    func c(_ id: String, _ status: CommentStatus, resolved: Bool = false) -> CommentInfo {
        CommentInfo(id: id, n: 1, surface: surface, anchor: CommentAnchor(x: 0, y: 0), thread: [], status: status, resolved: resolved, at: "")
    }
    let counts = CommentCounts.line([c("c1", .done), c("c2", .question), c("c3", .sent), c("c4", .done, resolved: true)])
    #expect(counts.open == 3 && counts.done == 1 && counts.waiting == 1)
    let batch = CommentBatch(text: "1 comment on «a.html» (/a.html):", surface: surface, ids: ["c1"], at: "")
    #expect(CommentCounts.batch(for: "1 comment on «a.html» (/a.html):\n\n[Image omitted]", in: [batch]) == batch)
    #expect(CommentCounts.batch(for: "something else", in: [batch]) == nil)
}

@Test @MainActor func theScriptsMessagesBecomePicksAndPlaces() {
    let layer = CommentLayer()
    var picked: CommentLayer.Pick?
    layer.onPick = { picked = $0 }
    layer.track(["c1": CommentAnchor(x: 0.5, y: 0.5), "c2": CommentAnchor(x: 0, y: 0)])
    layer.receive(["type": "places", "places": ["c1": [10.0, 20.0, 0.0, 0.0], "c2": NSNull()]])
    #expect(layer.places["c1"] == .some(CommentLayer.Place(point: CGPoint(x: 10, y: 20), size: .zero)))
    // Its element is gone: Unplaced, never moved to another.
    #expect(layer.places["c2"] == .some(nil))
    layer.receive(["type": "pick", "anchor": ["selector": "button.save", "tag": "button", "role": "button", "name": "Save", "x": 0.4, "y": 0.5], "rect": [100.0, 200.0, 60.0, 30.0], "point": [124.0, 215.0]])
    #expect(picked?.anchor.selector == "button.save" && picked?.anchor.role == "button" && picked?.rect == CGRect(x: 100, y: 200, width: 60, height: 30))
    layer.receive(["type": "hover", "rect": [1.0, 2.0, 3.0, 4.0], "label": "button · Save"])
    #expect(layer.hover == CommentLayer.Hover(rect: CGRect(x: 1, y: 2, width: 3, height: 4), label: "button · Save"))
}

@Test @MainActor func thePageCantSeeTheLayerAndAPickFindsItsElementAgain() async throws {
    let layer = CommentLayer()
    let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 600, height: 400), configuration: WKWebViewConfiguration())
    layer.attach(to: view)
    view.loadHTMLString("""
    <html><body style="margin:0">
      <h1 class="title" style="margin:0;height:40px">Settings</h1>
      <section id="accounts"><div class="row">Claude</div><div class="row">OpenAI</div></section>
      <footer><button class="b2">Cancel</button><button class="b1 btn-x7f3k2a">Save</button></footer>
    </body></html>
    """, baseURL: nil)
    for _ in 0..<100 {
        // The blank page before the load is "complete" too: wait for this page's own footer.
        if (try? await view.evaluateJavaScript("document.readyState === 'complete' && !!document.querySelector('footer')")) as? Bool == true { break }
        try await Task.sleep(for: .milliseconds(50))
    }
    // The page's own scripts don't see it (71 SG1).
    #expect((try? await view.evaluateJavaScript("typeof window.__piopioComments")) as? String == "undefined")
    let seen = try await view.callAsyncJavaScript("return typeof window.__piopioComments", arguments: [:], in: nil, contentWorld: CommentLayer.world) as? String
    #expect(seen == "object")

    // A pick on Save: a selector that finds it alone (the made-up class left out), its role and name.
    let rect = try #require(try await view.callAsyncJavaScript("const r = [...document.querySelectorAll('button')][1].getBoundingClientRect(); return [r.left + 5, r.top + 5]", arguments: [:], in: nil, contentWorld: CommentLayer.world) as? [Double])
    let anchor = try #require(try await view.callAsyncJavaScript("return window.__piopioComments.describeAt(x, y)", arguments: ["x": rect[0], "y": rect[1]], in: nil, contentWorld: CommentLayer.world) as? [String: Any])
    #expect(anchor["selector"] as? String == "button.b1")
    #expect(anchor["role"] as? String == "button" && anchor["name"] as? String == "Save")
    #expect((anchor["styles"] as? String)?.contains("font: ") == true)

    // The page changes (the agent's edit): found by its selector; renamed and moved, by its role and name.
    _ = try await view.evaluateJavaScript("document.querySelector('footer').prepend(document.createElement('span'))")
    let again = try await view.callAsyncJavaScript("return window.__piopioComments.placeOf({ selector: 'footer > button.b1', tag: 'button', role: 'button', name: 'Save', x: 0.5, y: 0.5 })", arguments: [:], in: nil, contentWorld: CommentLayer.world) as? [Double]
    #expect(again?.count == 4)
    let byName = try await view.callAsyncJavaScript("return window.__piopioComments.placeOf({ selector: 'nav > a.gone', tag: 'button', role: 'button', name: 'Save', x: 0, y: 0 })", arguments: [:], in: nil, contentWorld: CommentLayer.world) as? [Double]
    #expect(byName?.count == 4)
    let gone = try await view.callAsyncJavaScript("return window.__piopioComments.placeOf({ selector: 'nav > a.gone', tag: 'a', name: 'Pricing', x: 0, y: 0 })", arguments: [:], in: nil, contentWorld: CommentLayer.world)
    #expect(gone == nil || gone is NSNull)
}

@Test @MainActor func onAPageAlreadyShowingThePinFollowsItsElementWhenThePageChanges() async throws {
    // The Browser's preview (71 C2): the page is there before the layer, and the dev server changes it in place.
    let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 600, height: 400), configuration: WKWebViewConfiguration())
    view.loadHTMLString("""
    <html><body style="margin:0"><main><div class="inv" style="height:40px">INV-0412</div><button class="go">Open</button></main></body></html>
    """, baseURL: nil)
    for _ in 0..<100 {
        if (try? await view.evaluateJavaScript("!!document.querySelector('button.go')")) as? Bool == true { break }
        try await Task.sleep(for: .milliseconds(50))
    }
    let layer = CommentLayer()
    layer.takesC = false
    layer.attach(to: view)
    layer.track(["c1": CommentAnchor(selector: "button.go", tag: "button", role: "button", name: "Open", x: 0, y: 0)])
    func y() async -> CGFloat? {
        for _ in 0..<60 {
            if case .some(.some(let place)) = layer.places["c1"] { return place.point.y }
            try? await Task.sleep(for: .milliseconds(50))
        }
        return nil
    }
    let before = try #require(await y())
    #expect(before == 40)
    // Hot reload: a row appears above it; the pin moves with the button.
    _ = try await view.evaluateJavaScript("document.querySelector('main').prepend(Object.assign(document.createElement('div'), { style: 'height:100px' }))")
    for _ in 0..<60 {
        if case .some(.some(let place)) = layer.places["c1"], place.point.y == 140 { break }
        try await Task.sleep(for: .milliseconds(50))
    }
    #expect(layer.places["c1"] == .some(CommentLayer.Place(point: CGPoint(x: 0, y: 140), size: .zero)))
    // Your app keeps its C key.
    #expect(try await view.callAsyncJavaScript("return typeof window.__piopioComments.keys", arguments: [:], in: nil, contentWorld: CommentLayer.world) as? String == "function")
}

@Test @MainActor func aPickWithOptionGoesToTheMessage() {
    let layer = CommentLayer()
    var picked: CommentLayer.Pick?
    layer.onPick = { picked = $0 }
    layer.receive(["type": "pick", "anchor": ["tag": "button", "x": 0.5, "y": 0.5], "rect": [0.0, 0.0, 10.0, 10.0], "point": [5.0, 5.0], "alt": true])
    #expect(picked?.alt == true)
    let anchor = CommentAnchor(selector: "button.go", tag: "button", role: "button", name: "Open the invoice: INV-0412", x: 0.5, y: 0.5, styles: "font: 600 13px")
    let surface = CommentSurface(kind: .page, key: "localhost:5173/invoices", title: "Invoices")
    #expect(ElementNote.name(anchor) == "button «Open the invoice- INV-04»")
    #expect(ElementNote.text(anchor, on: surface) == "An element the user pointed at, on «Invoices» (localhost:5173/invoices):\nselector: button.go\nrole: button\nname: Open the invoice: INV-0412\nstyles: font: 600 13px")
}

@Test func aPinOnADevicesScreenKeepsToItsWords() throws {
    // A simulator's screen (71 C5): the words under the pin and their box, found again when the app moves them.
    let boxes = [ScreenAnchors.Box(text: "3 birds", rect: CGRect(x: 0.40, y: 0.60, width: 0.20, height: 0.03)), ScreenAnchors.Box(text: "Add a bird", rect: CGRect(x: 0.30, y: 0.20, width: 0.40, height: 0.05))]
    let a = ScreenAnchors.anchor(at: CGPoint(x: 0.45, y: 0.61), boxes: boxes)
    #expect(a.tag == "screen" && a.name == "3 birds" && a.role == "text")
    #expect(a.frame == .init(x: 0.40, y: 0.60, width: 0.20, height: 0.03))
    // Near words count; far from any, the pin has none and stays where it is.
    #expect(ScreenAnchors.anchor(at: CGPoint(x: 0.45, y: 0.67), boxes: boxes).name == "3 birds")
    let blank = ScreenAnchors.anchor(at: CGPoint(x: 0.9, y: 0.95), boxes: boxes)
    #expect(blank.name == nil && blank.frame == nil)
    #expect(ScreenAnchors.place(blank, boxes: []) == CGPoint(x: 0.9, y: 0.95))
    // The app moved its counter down: the pin goes with its words, at the same spot on them.
    let moved = [ScreenAnchors.Box(text: "3 birds", rect: CGRect(x: 0.40, y: 0.80, width: 0.20, height: 0.03))]
    let p = try #require(ScreenAnchors.place(a, boxes: moved))
    #expect(abs(p.x - 0.45) < 1e-9 && abs(p.y - 0.81) < 1e-9)
    // Gone from the screen: Unplaced, never moved to other words.
    #expect(ScreenAnchors.place(a, boxes: [ScreenAnchors.Box(text: "4 birds", rect: CGRect(x: 0.4, y: 0.6, width: 0.2, height: 0.03))]) == nil)
    // An area keeps its size, in fractions.
    let area = ScreenAnchors.anchor(at: CGPoint(x: 0.1, y: 0.2), size: CGSize(width: 0.8, height: 0.15), boxes: boxes)
    #expect(area.width == 0.8 && area.height == 0.15)
}

@Test func onAndroidAPinTakesTheControlItsWordsAreIn() throws {
    // uiautomator's layout (71 C5 on Android): a button whose label is a node of its own, an image with only a
    // description, and a clickable icon with no words; bounds in pixels of a 1080 × 2400 screen.
    let xml = """
    <?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
    <node index="0" text="" resource-id="" class="android.widget.FrameLayout" clickable="false" bounds="[0,0][1080,2400]">
    <node index="0" text="" resource-id="com.birds:id/add" class="android.widget.Button" clickable="true" bounds="[100,1000][980,1160]">
    <node index="0" text="Add a bird" resource-id="com.birds:id/add_label" class="android.widget.TextView" clickable="false" bounds="[300,1040][780,1120]" /></node>
    <node index="1" text="" content-desc="Ana &amp; Ñu" resource-id="com.birds:id/photo" class="android.widget.ImageView" clickable="false" bounds="[100,400][980,900]" />
    <node index="2" text="" resource-id="com.birds:id/settings" class="android.widget.ImageButton" clickable="true" bounds="[960,80][1060,180]" />
    </node></hierarchy>
    """
    let boxes = AndroidLayout.boxes(xml, size: CGSize(width: 1080, height: 2400))
    #expect(boxes.map(\.text) == ["", "Add a bird", "Ana & Ñu", ""])
    #expect(boxes[1].role == "TextView" && boxes[0].role == "Button" && boxes[0].clickable)

    // A click on the label: the button it's in, with its id, its kind, its box and the label's words.
    let a = ScreenAnchors.anchor(at: CGPoint(x: 500.0 / 1080, y: 1080.0 / 2400), boxes: boxes)
    #expect(a.name == "Add a bird" && a.selector == "com.birds:id/add" && a.role == "Button")
    let f = try #require(a.frame)
    #expect(abs(f.x - 100.0 / 1080) < 1e-9 && abs(f.width - 880.0 / 1080) < 1e-9)
    // Inside the button but off its label: the same button.
    let off = ScreenAnchors.anchor(at: CGPoint(x: 150.0 / 1080, y: 1010.0 / 2400), boxes: boxes)
    #expect(off.name == "Add a bird" && off.selector == "com.birds:id/add")
    // The button moves down: the pin goes with it, by its id.
    let down = boxes.map { b in var b = b; if b.id?.hasPrefix("com.birds:id/add") == true { b.rect.origin.y += 0.1 }; return b }
    #expect(abs((ScreenAnchors.place(a, boxes: down)?.y ?? 0) - (1080.0 / 2400 + 0.1)) < 1e-9)
    // Only a description: that's its words.
    #expect(ScreenAnchors.anchor(at: CGPoint(x: 0.5, y: 600.0 / 2400), boxes: boxes).name == "Ana & Ñu")
    // An icon with no words: by its id, followed when it moves.
    let icon = ScreenAnchors.anchor(at: CGPoint(x: 1000.0 / 1080, y: 120.0 / 2400), boxes: boxes)
    #expect(icon.name == nil && icon.selector == "com.birds:id/settings" && icon.role == "ImageButton")
    let moved = [ScreenAnchors.Box(text: "", rect: CGRect(x: 0.1, y: 0.05, width: 0.09, height: 0.04), id: "com.birds:id/settings", role: "ImageButton", clickable: true)]
    let p = try #require(ScreenAnchors.place(icon, boxes: moved))
    #expect(abs(p.x - (0.1 + (1000.0 - 960) / 1080)) < 1e-9)
    // Gone: Unplaced.
    #expect(ScreenAnchors.place(icon, boxes: []) == nil)

    // A list's rows share an id: after a scroll the pin stays on its own row's words, not the row now where it was.
    let row = ScreenAnchors.anchor(at: CGPoint(x: 0.3, y: 0.205), boxes: [ScreenAnchors.Box(text: "Network", rect: CGRect(x: 0.1, y: 0.2, width: 0.5, height: 0.02), id: "android:id/title", role: "TextView")])
    let scrolled = [ScreenAnchors.Box(text: "Display", rect: CGRect(x: 0.1, y: 0.2, width: 0.5, height: 0.02), id: "android:id/title", role: "TextView"),
                    ScreenAnchors.Box(text: "Network", rect: CGRect(x: 0.1, y: 0.1, width: 0.5, height: 0.02), id: "android:id/title", role: "TextView")]
    #expect(abs((ScreenAnchors.place(row, boxes: scrolled)?.y ?? 0) - 0.105) < 1e-9)
    #expect(ScreenAnchors.place(row, boxes: [scrolled[0]]) == nil)
}

@Test func onAndroidAPinOnARowWithNoIdOfItsOwnFindsTheRowAgain() throws {
    // Android's Settings, as uiautomator gives it: each row takes the click, with no id and no words of its own; its
    // title and summary are labels inside it, and every row's title has the same id.
    func settings(top: Int) -> String {
        let rows = [("Network & internet", "Mobile, Wi‑Fi, hotspot"), ("Apps", "Recent apps, default apps"), ("Battery", "Charged")]
        let nodes = rows.enumerated().map { i, r in
            let y = top + i * 231
            return """
            <node text="" resource-id="" class="android.widget.LinearLayout" clickable="true" bounds="[0,\(y)][1080,\(y + 231)]">
            <node text="\(r.0.replacingOccurrences(of: "&", with: "&amp;"))" resource-id="android:id/title" class="android.widget.TextView" clickable="false" bounds="[189,\(y + 54)][625,\(y + 125)]" />
            <node text="\(r.1)" resource-id="android:id/summary" class="android.widget.TextView" clickable="false" bounds="[189,\(y + 125)][540,\(y + 176)]" /></node>
            """
        }.joined()
        return "<hierarchy rotation=\"0\"><node text=\"\" resource-id=\"\" class=\"android.widget.FrameLayout\" clickable=\"false\" bounds=\"[0,0][1080,2400]\">\(nodes)</node></hierarchy>"
    }
    let size = CGSize(width: 1080, height: 2400)
    let boxes = AndroidLayout.boxes(settings(top: 770), size: size)
    // A click on "Apps": its row, named by the labels in it.
    let a = ScreenAnchors.anchor(at: CGPoint(x: 300.0 / 1080, y: 1060.0 / 2400), boxes: boxes)
    #expect(a.name == "Apps Recent apps, default apps" && a.selector == nil && a.role == "LinearLayout")
    // Where it is now, and after the list scrolls up a row: on the Apps row still.
    #expect(abs((ScreenAnchors.place(a, boxes: boxes)?.y ?? 0) - 1060.0 / 2400) < 1e-9)
    let scrolled = AndroidLayout.boxes(settings(top: 539), size: size)
    #expect(abs((ScreenAnchors.place(a, boxes: scrolled)?.y ?? 0) - (1060.0 - 231) / 2400) < 1e-9)
}
