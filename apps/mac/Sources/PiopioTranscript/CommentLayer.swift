import AppKit
import Observation
import PiopioKit
import SwiftUI
import WebKit

/// Comments on what you see (docs/spec/71): a script Piopio puts in a page it shows (a visual, an HTML file) to pick
/// the element under a click or a drag, and to find comments' elements again after every change. It runs in a content
/// world of its own (SG1), so the page's scripts can't see it, call it, or fake a pick; while comment mode is on, the
/// page gets no clicks (SG3). The pins, the highlight and the bubble are drawn by the app above the web view, from the
/// rectangles this reports, never inside the page.
@MainActor @Observable public final class CommentLayer: NSObject {
    public static let world = WKContentWorld.world(name: "piopio-comments")
    static let handler = "piopioComments"

    /// What the pointer is over in comment mode: its rectangle in the view, and "button · Save".
    public struct Hover: Equatable, Sendable {
        public var rect: CGRect
        public var label: String
    }

    /// A click or a drag in comment mode: where (an element and the point in it), the rectangle to crop, the point.
    public struct Pick: Sendable {
        public var anchor: CommentAnchor
        public var rect: CGRect
        public var point: CGPoint
        /// ⌥ was held: the element goes into the message, without a pin (71 CV5).
        public var alt = false

        public init(anchor: CommentAnchor, rect: CGRect, point: CGPoint, alt: Bool = false) {
            self.anchor = anchor
            self.rect = rect
            self.point = point
            self.alt = alt
        }
    }

    /// Where a tracked comment is now, in the view's coordinates; `nil` when its element can't be found (Unplaced).
    public struct Place: Equatable, Sendable {
        public var point: CGPoint
        public var size: CGSize
        public var isArea: Bool { size.width > 0 && size.height > 0 }

        public init(point: CGPoint, size: CGSize) {
            self.point = point
            self.size = size
        }
    }

    public private(set) var on = false
    public private(set) var hover: Hover?
    /// A drag in progress, in the view.
    public private(set) var dragging: CGRect?
    /// Every tracked comment's place, by its key (a comment's id or a draft's).
    public private(set) var places: [String: Place?] = [:]
    /// The page loaded at least once since `attach`.
    public private(set) var ready = false

    /// C on the page (outside a field) turns comment mode on and off: on a visual or a mock, not on your own app,
    /// whose C is its own (the Browser's preview).
    public var takesC = true {
        didSet { run("window.__piopioComments && window.__piopioComments.keys(\(takesC))") }
    }

    public var onPick: ((Pick) -> Void)?
    /// Esc in the page, or C outside a field: the app turns the mode off or on.
    public var onEscape: (() -> Void)?
    public var onToggle: (() -> Void)?

    public weak private(set) var webView: WKWebView?
    private var anchors: [String: CommentAnchor] = [:]

    public override init() { super.init() }

    /// Puts the script and its message handler in a web view's configuration. Before the page loads, the script goes in
    /// at document start, so its listeners come before the page's own; a page already showing (the Browser's preview)
    /// gets it now too, and at document start from its next load on.
    public func attach(to view: WKWebView) {
        guard webView !== view else { return }
        webView = view
        let controller = view.configuration.userContentController
        controller.addUserScript(WKUserScript(source: Self.script, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: Self.world))
        controller.removeScriptMessageHandler(forName: Self.handler, contentWorld: Self.world)
        controller.add(CommentLayerProxy(self), contentWorld: Self.world, name: Self.handler)
        view.evaluateJavaScript(Self.script, in: nil, in: Self.world) { [weak self] _ in
            guard let self else { return }
            self.run("window.__piopioComments.keys(\(self.takesC))")
        }
    }

    public func setOn(_ value: Bool) {
        on = value
        if !value { hover = nil; dragging = nil }
        run("window.__piopioComments && window.__piopioComments.mode(\(value))")
    }

    /// The comments to keep pins on: their places come back now and after every scroll, resize, reload or change.
    public func track(_ anchors: [String: CommentAnchor]) {
        guard anchors != self.anchors else { return }
        self.anchors = anchors
        places = places.filter { anchors[$0.key] != nil }
        send()
    }

    /// The page loaded again (a new version, the file changed): mode and tracked comments go back in.
    public func pageLoaded() {
        ready = true
        run("window.__piopioComments && window.__piopioComments.keys(\(takesC))")
        if on { run("window.__piopioComments && window.__piopioComments.mode(true)") }
        send()
    }

    private func send() {
        guard let data = try? JSONEncoder().encode(anchors), let json = String(data: data, encoding: .utf8) else { return }
        run("window.__piopioComments && window.__piopioComments.track(\(json))")
    }

    private func run(_ js: String) {
        webView?.evaluateJavaScript(js, in: nil, in: Self.world, completionHandler: nil)
    }

    /// A message from the script (main frame only).
    func receive(_ body: [String: Any]) {
        switch body["type"] as? String {
        case "hover":
            if let r = Self.rect(body["rect"]) { hover = Hover(rect: r, label: body["label"] as? String ?? "") } else { hover = nil }
        case "drag":
            dragging = Self.rect(body["rect"])
        case "pick":
            dragging = nil
            guard let raw = body["anchor"], let data = try? JSONSerialization.data(withJSONObject: raw), let anchor = try? JSONDecoder().decode(CommentAnchor.self, from: data),
                  let rect = Self.rect(body["rect"]), let point = body["point"] as? [Double], point.count == 2 else { return }
            onPick?(Pick(anchor: anchor, rect: rect, point: CGPoint(x: point[0], y: point[1]), alt: body["alt"] as? Bool ?? false))
        case "places":
            guard let all = body["places"] as? [String: Any] else { return }
            var next: [String: Place?] = [:]
            for key in anchors.keys {
                if let p = all[key] as? [Double], p.count == 4 { next[key] = Place(point: CGPoint(x: p[0], y: p[1]), size: CGSize(width: p[2], height: p[3])) } else { next[key] = .some(nil) }
            }
            if next != places { places = next }
        case "escape":
            onEscape?()
        case "toggle":
            onToggle?()
        default:
            break
        }
    }

    static func rect(_ value: Any?) -> CGRect? {
        guard let r = value as? [Double], r.count == 4 else { return nil }
        return CGRect(x: r[0], y: r[1], width: r[2], height: r[3])
    }

    // MARK: Pictures

    /// A crop of a comment's spot (71 CV3): the element or the area with some room around it, and the pin drawn on it.
    public func crop(_ pick: Pick, number: Int) async -> Data? {
        guard let view = webView else { return nil }
        let frame = Self.cropRect(around: pick.rect, point: pick.point, in: view.bounds.size)
        guard frame.width >= 4, frame.height >= 4 else { return nil }
        let config = WKSnapshotConfiguration()
        config.rect = view.isFlipped ? frame : CGRect(x: frame.minX, y: view.bounds.height - frame.maxY, width: frame.width, height: frame.height)
        guard let image = try? await view.takeSnapshot(configuration: config) else { return nil }
        let pin = CGPoint(x: pick.point.x - frame.minX, y: pick.point.y - frame.minY)
        return Self.jpeg(image, maxWidth: 640, pin: (pin, number, frame.size))
    }

    /// The whole view, for the message's `view.jpg`.
    public func picture() async -> Data? {
        guard let view = webView, let image = try? await view.takeSnapshot(configuration: nil) else { return nil }
        return Self.jpeg(image, maxWidth: 1280, pin: nil)
    }

    /// The rectangle to crop: the picked rectangle (a point gets 120 × 80 around it) with 24 pt around, at least
    /// 168 × 128 around the point (a short word or a small icon gets some of what's near it), at most 600 × 400 centred
    /// on the point, inside the view.
    nonisolated public static func cropRect(around rect: CGRect, point: CGPoint, in size: CGSize) -> CGRect {
        var r = rect.width < 1 || rect.height < 1 ? CGRect(x: point.x - 60, y: point.y - 40, width: 120, height: 80) : rect
        r = r.insetBy(dx: -24, dy: -24)
        if r.width < 168 { r = CGRect(x: point.x - 84, y: r.minY, width: 168, height: r.height) }
        if r.height < 128 { r = CGRect(x: r.minX, y: point.y - 64, width: r.width, height: 128) }
        if r.width > 600 { r = CGRect(x: min(max(r.minX, point.x - 300), r.maxX - 600), y: r.minY, width: 600, height: r.height) }
        if r.height > 400 { r = CGRect(x: r.minX, y: min(max(r.minY, point.y - 200), r.maxY - 400), width: r.width, height: 400) }
        return r.intersection(CGRect(origin: .zero, size: size)).integral
    }

    /// A picture as JPEG, no wider than `maxWidth` pixels, with a pin drawn at `point` (in points of a picture `size` big).
    public static func jpeg(_ image: NSImage, maxWidth: CGFloat, pin: (point: CGPoint, number: Int, size: CGSize)?) -> Data? {
        guard let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
        let scale = min(1, maxWidth / CGFloat(cg.width))
        let w = max(1, Int(CGFloat(cg.width) * scale)), h = max(1, Int(CGFloat(cg.height) * scale))
        guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        defer { NSGraphicsContext.restoreGraphicsState() }
        NSColor.white.setFill()
        NSRect(x: 0, y: 0, width: w, height: h).fill()
        NSGraphicsContext.current?.cgContext.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        if let pin {
            // The picture's points to pixels, and AppKit's origin at the bottom.
            let k = CGFloat(w) / max(1, pin.size.width)
            let d: CGFloat = 22 * k
            // Above and to the right of the spot, as the pin sits in the app: what it points at stays in sight.
            let c = CGPoint(x: (pin.point.x + 7) * k, y: CGFloat(h) - (pin.point.y - 11) * k)
            let circle = NSBezierPath(ovalIn: CGRect(x: c.x - d / 2, y: c.y - d / 2, width: d, height: d))
            NSColor.white.setFill(); NSBezierPath(ovalIn: CGRect(x: c.x - d / 2 - 2 * k, y: c.y - d / 2 - 2 * k, width: d + 4 * k, height: d + 4 * k)).fill()
            NSColor(calibratedWhite: 0.12, alpha: 1).setFill(); circle.fill()
            let label = NSAttributedString(string: "\(pin.number)", attributes: [.font: NSFont.systemFont(ofSize: 11 * k, weight: .semibold), .foregroundColor: NSColor.white])
            let s = label.size()
            label.draw(at: CGPoint(x: c.x - s.width / 2, y: c.y - s.height / 2))
        }
        return rep.representation(using: .jpeg, properties: [.compressionFactor: 0.8])
    }

    // MARK: The script

    /// Runs in `world`. `mode(on)` turns picking on and off; `track({key: anchor})` sets the comments to place. It posts
    /// `hover`, `drag`, `pick`, `places`, `escape` and `toggle`. Rectangles are [x, y, width, height] in CSS pixels of the
    /// viewport, which are the web view's points (no zoom).
    public static let script = #"""
    (() => {
      if (window.__piopioComments) return;
      const post = (m) => { try { window.webkit.messageHandlers.piopioComments.postMessage(m); } catch (e) {} };
      const squash = (s) => String(s || "").replace(/\s+/g, " ").trim();
      const ROLES = { A: "link", BUTTON: "button", H1: "heading", H2: "heading", H3: "heading", H4: "heading", H5: "heading", H6: "heading",
        INPUT: "textbox", TEXTAREA: "textbox", SELECT: "combobox", IMG: "img", NAV: "navigation", UL: "list", OL: "list", LI: "listitem",
        TABLE: "table", TR: "row", TD: "cell", TH: "columnheader", FORM: "form", HEADER: "banner", FOOTER: "contentinfo", MAIN: "main", DIALOG: "dialog", LABEL: "label" };
      const roleOf = (el) => {
        const r = el.getAttribute && el.getAttribute("role");
        if (r) return r;
        if (el.tagName === "INPUT" && /^(checkbox|radio|range)$/.test(el.type)) return el.type === "range" ? "slider" : el.type;
        if (el.tagName === "INPUT" && /^(button|submit|reset)$/.test(el.type)) return "button";
        if (el.tagName === "A" && !el.hasAttribute("href")) return undefined;
        return ROLES[el.tagName];
      };
      const nameOf = (el) => {
        const a = el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("title");
        if (a) return squash(a).slice(0, 120);
        if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") return squash(el.placeholder || el.value).slice(0, 120);
        return squash(el.innerText || el.textContent).slice(0, 120);
      };
      const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^\w-]/g, "\\$&"));
      const unique = (sel) => { try { return document.querySelectorAll(sel).length === 1; } catch (e) { return false; } };
      // Class names a build tool made up (hashes, CSS modules) change with every build: they're left out.
      const lasting = (c) => c.length < 32 && !/\d{3,}|^css-|^jsx-|^_|__|^sc-|[a-zA-Z]+-[a-zA-Z0-9]{5,}$/.test(c);
      const part = (el) => {
        if (el.id && unique("#" + esc(el.id))) return "#" + esc(el.id);
        const cls = [...el.classList].filter(lasting).slice(0, 2);
        return el.tagName.toLowerCase() + cls.map((c) => "." + esc(c)).join("");
      };
      const selectorOf = (el) => {
        let sel = "";
        for (let e = el; e && e.nodeType === 1 && e !== document.documentElement; e = e.parentElement) {
          let p = part(e);
          const join = (x) => (sel ? x + " > " + sel : x);
          if (unique(join(p))) return join(p);
          if (!p.startsWith("#") && e.parentElement) {
            const same = [...e.parentElement.children].filter((x) => x.tagName === e.tagName);
            if (same.length > 1) { p += ":nth-of-type(" + (same.indexOf(e) + 1) + ")"; if (unique(join(p))) return join(p); }
          }
          sel = join(p);
          if (p.startsWith("#")) return sel;
        }
        return sel;
      };
      const stylesOf = (el) => {
        const c = getComputedStyle(el), r = el.getBoundingClientRect(), out = [];
        out.push("font: " + c.fontWeight + " " + c.fontSize + " " + squash(c.fontFamily.split(",")[0]).replace(/["']/g, ""));
        out.push("color: " + c.color);
        if (c.backgroundColor && c.backgroundColor !== "rgba(0, 0, 0, 0)") out.push("background: " + c.backgroundColor);
        out.push("display: " + c.display);
        if (c.position !== "static") out.push("position: " + c.position);
        if (c.margin && c.margin !== "0px") out.push("margin: " + c.margin);
        if (c.padding && c.padding !== "0px") out.push("padding: " + c.padding);
        if (c.textAlign && c.textAlign !== "start") out.push("text-align: " + c.textAlign);
        out.push("size: " + Math.round(r.width) + "×" + Math.round(r.height));
        return out.join("; ");
      };
      const label = (el) => {
        const role = roleOf(el), name = nameOf(el);
        return el.tagName.toLowerCase() + (role && role !== el.tagName.toLowerCase() ? " · " + role : "") + (name ? " · " + name.slice(0, 32) : "");
      };
      const box = (r) => [r.left, r.top, r.width, r.height];
      const at = (x, y) => { const el = document.elementFromPoint(x, y); return el && el !== document.documentElement ? el : document.body; };

      let on = false, down = null, hoverEl = null, anchors = {}, frame = 0, takesC = true;

      const describe = (el, x, y, w, h) => {
        const r = el.getBoundingClientRect();
        const a = { selector: selectorOf(el) || undefined, tag: el.tagName.toLowerCase(),
          x: r.width ? (x - r.left) / r.width : 0, y: r.height ? (y - r.top) / r.height : 0,
          html: el.outerHTML.slice(0, 2048), styles: stylesOf(el) };
        const role = roleOf(el), name = nameOf(el), text = squash(el.textContent).slice(0, 200);
        if (role) a.role = role;
        if (name) a.name = name;
        if (text && text !== name) a.text = text;
        if (w && h) { a.width = w; a.height = h; }
        return a;
      };

      const swallow = (e) => { if (on && e.isTrusted) { e.preventDefault(); e.stopImmediatePropagation(); } };
      for (const t of ["click", "dblclick", "mousedown", "mouseup", "auxclick", "contextmenu", "touchstart", "touchend", "dragstart", "selectstart", "submit"])
        addEventListener(t, swallow, true);

      addEventListener("pointerdown", (e) => {
        if (!on || !e.isTrusted) return;
        swallow(e);
        if (e.button === 0) down = { x: e.clientX, y: e.clientY, el: at(e.clientX, e.clientY) };
      }, true);
      addEventListener("pointermove", (e) => {
        if (!on || !e.isTrusted) return;
        swallow(e);
        if (down) {
          const x = Math.min(down.x, e.clientX), y = Math.min(down.y, e.clientY), w = Math.abs(e.clientX - down.x), h = Math.abs(e.clientY - down.y);
          if (w > 8 || h > 8) post({ type: "drag", rect: [x, y, w, h] });
          return;
        }
        const el = at(e.clientX, e.clientY);
        if (el !== hoverEl) { hoverEl = el; post({ type: "hover", rect: el ? box(el.getBoundingClientRect()) : null, label: el ? label(el) : "" }); }
      }, true);
      addEventListener("pointerup", (e) => {
        if (!on || !e.isTrusted || !down) return;
        swallow(e);
        const d = down; down = null;
        const x = Math.min(d.x, e.clientX), y = Math.min(d.y, e.clientY), w = Math.abs(e.clientX - d.x), h = Math.abs(e.clientY - d.y);
        if (w > 8 || h > 8) {
          // An area: the element where it starts, the corner in it, and its size.
          const el = at(x + 1, y + 1);
          post({ type: "pick", anchor: describe(el, x, y, w, h), rect: [x, y, w, h], point: [x, y], alt: e.altKey });
        } else {
          post({ type: "pick", anchor: describe(d.el, d.x, d.y), rect: box(d.el.getBoundingClientRect()), point: [d.x, d.y], alt: e.altKey });
        }
      }, true);
      // The pointer left the page: no outline stays behind.
      const leave = () => { if (on && hoverEl) { hoverEl = null; post({ type: "hover", rect: null }); } };
      document.documentElement.addEventListener("mouseleave", leave);
      addEventListener("blur", leave);
      addEventListener("keydown", (e) => {
        if (!e.isTrusted) return;
        if (on && e.key === "Escape") { swallow(e); post({ type: "escape" }); return; }
        const t = e.target, typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
        if (takesC && !typing && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "c" || e.key === "C")) { e.preventDefault(); post({ type: "toggle" }); }
      }, true);

      // Finding a comment's element again: by its selector, then by its role and name, then by its text.
      const find = (a) => {
        let el = null;
        if (a.selector) { try { el = document.querySelector(a.selector); } catch (e) {} }
        const want = squash(a.name || a.text || "").slice(0, 60);
        if (el && want && a.tag && el.tagName.toLowerCase() !== a.tag) el = null;
        if (!el && want) {
          const pool = [...document.querySelectorAll(a.tag || "*")];
          el = pool.find((e) => roleOf(e) === a.role && nameOf(e).startsWith(want))
            || pool.find((e) => nameOf(e).startsWith(want) && ![...e.children].some((c) => nameOf(c).startsWith(want)))
            || null;
        }
        return el && el.isConnected ? el : null;
      };
      const place = (a) => {
        const el = find(a);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (!r.width && !r.height) return null;
        return [r.left + a.x * r.width, r.top + a.y * r.height, a.width || 0, a.height || 0];
      };
      const report = () => {
        frame = 0;
        const places = {};
        for (const k of Object.keys(anchors)) places[k] = place(anchors[k]);
        post({ type: "places", places });
      };
      // A timer, not requestAnimationFrame: WebKit stops frames while the window is behind others, and the places
      // must be right when it comes back.
      const soon = () => { if (!frame) frame = setTimeout(report, 30); };
      addEventListener("scroll", soon, true);
      addEventListener("resize", soon);
      addEventListener("load", soon);
      new MutationObserver(soon).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });

      window.__piopioComments = {
        mode(value) { on = !!value; down = null; hoverEl = null; if (!on) post({ type: "hover", rect: null }); },
        track(list) { anchors = list || {}; soon(); },
        keys(value) { takesC = !!value; },
        describeAt(x, y) { return describe(at(x, y), x, y); },
        placeOf(a) { return place(a); },
      };
    })();
    """#
}

/// The script's messages, held weakly (the user content controller keeps its handlers).
final class CommentLayerProxy: NSObject, WKScriptMessageHandler {
    private weak var layer: CommentLayer?

    init(_ layer: CommentLayer) { self.layer = layer }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        MainActor.assumeIsolated {
            guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any] else { return }
            layer?.receive(body)
        }
    }
}

// MARK: Counting

/// What the tray says (71 §3, direction A): "3 comments · 2 done · 1 waiting for you".
public enum CommentCounts {
    public static func line(_ comments: [CommentInfo]) -> (open: Int, done: Int, waiting: Int) {
        let open = comments.filter { !$0.resolved }
        return (open.count, open.filter { $0.status == .done }.count, open.filter { $0.status == .question }.count)
    }

    /// The batch a user message is, when it starts with one's text (the engine keeps them word for word).
    public static func batch(for text: String, in batches: [CommentBatch]) -> CommentBatch? {
        batches.last { !$0.text.isEmpty && text.hasPrefix($0.text) }
    }
}

// MARK: Pages

/// A visual in the View tab (docs/spec/71 DS2): scrolling, with the comment layer, and `piopio.send` and `prefill`
/// going to `answer`. A new version (other HTML) loads in the same web view.
public struct CommentableVisual: NSViewRepresentable {
    let title: String
    let html: String
    let layer: CommentLayer
    let answer: @MainActor (String, Bool) -> Void

    public init(title: String, html: String, layer: CommentLayer, answer: @escaping @MainActor (String, Bool) -> Void) {
        self.title = title
        self.html = html
        self.layer = layer
        self.answer = answer
    }

    public func makeNSView(context: Context) -> VisualWebView {
        let view = VisualWebView.make(scrolls: true)
        layer.attach(to: view)
        view.answer = answer
        view.onLoaded = { [weak layer] in layer?.pageLoaded() }
        view.setAccessibilityLabel(title)
        context.coordinator.shown = html
        view.show(html, title: title, scrolls: true)
        return view
    }

    public func updateNSView(_ view: VisualWebView, context: Context) {
        view.answer = answer
        guard context.coordinator.shown != html else { return }
        context.coordinator.shown = html
        view.show(html, title: title, scrolls: true)
    }

    public func makeCoordinator() -> Coordinator { Coordinator() }

    public final class Coordinator {
        var shown = ""
    }
}

/// An element added to your message with ⌥-click (71 CV5): what the model needs to know which one it is.
public enum ElementNote {
    /// "button «Save»", short enough for a chip.
    public static func name(_ a: CommentAnchor) -> String {
        let label = (a.name ?? a.text ?? "").prefix(24)
        let base = "\(a.tag ?? "element")\(label.isEmpty ? "" : " «\(label)»")"
        return base.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
    }

    public static func text(_ a: CommentAnchor, on surface: CommentSurface) -> String {
        var lines = ["An element the user pointed at, on «\(surface.title)» (\(surface.kind == .page ? surface.key : surface.path ?? "a visual in this conversation")):"]
        if let s = a.selector { lines.append("selector: \(s)") }
        if let r = a.role { lines.append("role: \(r)") }
        if let n = a.name { lines.append("name: \(n)") }
        if let t = a.text, t != a.name { lines.append("text: \(t)") }
        if let s = a.styles { lines.append("styles: \(s)") }
        if let h = a.html { lines.append("html: \(h)") }
        return lines.joined(separator: "\n")
    }
}

// MARK: A simulator's screen

/// Pins on a simulator's screen (docs/spec/71 C5). The screen is pixels, not a page: what's under a pin is read with
/// text recognition (`PSScreen.textBoxes`, as `simulator_tap` says what it touched), and a pin finds its words again
/// after the app changes. Points and boxes are fractions of the screen as it's seen.
public enum ScreenAnchors {
    public struct Box: Equatable, Sendable {
        public var text: String
        public var rect: CGRect
        /// An Android element's resource-id and kind ("Button"), from uiautomator; nil from text recognition.
        public var id: String?
        public var role: String?
        public var clickable: Bool

        public init(text: String, rect: CGRect, id: String? = nil, role: String? = nil, clickable: Bool = false) {
            self.text = text
            self.rect = rect
            self.id = id
            self.role = role
            self.clickable = clickable
        }
    }

    /// A pin at `point` (or an area of `size` from it): the words under it, or the nearest ones close by, and their box.
    public static func anchor(at point: CGPoint, size: CGSize? = nil, boxes: [Box]) -> CommentAnchor {
        var a = CommentAnchor(tag: "screen", x: Double(clamp(point.x)), y: Double(clamp(point.y)))
        if let size, size.width > 0, size.height > 0 { a.width = Double(size.width); a.height = Double(size.height) }
        // On Android, the smallest control under the point: a label inside it is that control (its id, kind and box).
        let control = boxes.filter { $0.clickable && $0.rect.contains(point) }.min(by: { area($0) < area($1) })
        func frame(_ r: CGRect) -> CommentAnchor.Frame { .init(x: Double(r.minX), y: Double(r.minY), width: Double(r.width), height: Double(r.height)) }
        if let box = under(point, boxes), control.map({ $0.rect.contains(box.rect) || !box.rect.insetBy(dx: -0.01, dy: -0.01).contains(point) }) != true {
            a.role = box.role ?? "text"
            a.name = box.text
            a.selector = box.id
            a.frame = frame(box.rect)
        } else if let control {
            // Its words are its own, or the labels inside it; with none (an icon), its id says which.
            let words = Self.words(control, boxes)
            a.role = control.role ?? "control"
            if !words.isEmpty { a.name = words }
            a.selector = control.id
            a.frame = frame(control.rect)
        }
        return a
    }

    /// The words under a point: the smallest with words that holds it (an Android label rather than the row around it),
    /// or the nearest within 8% of the screen (as `textAtX` does).
    public static func under(_ point: CGPoint, _ boxes: [Box]) -> Box? {
        let holding = boxes.filter { !$0.text.isEmpty && $0.rect.insetBy(dx: -0.01, dy: -0.01).contains(point) }
        if let hit = holding.min(by: { area($0) < area($1) }) { return hit }
        var best: (Box, CGFloat)?
        for b in boxes where !b.text.isEmpty {
            let dx = max(0, b.rect.minX - point.x, point.x - b.rect.maxX), dy = max(0, b.rect.minY - point.y, point.y - b.rect.maxY)
            let d = (dx * dx + dy * dy).squareRoot()
            if d < 0.08, d < (best?.1 ?? .infinity) { best = (b, d) }
        }
        return best?.0
    }

    /// Where a pin is now: by its words, the same ones nearest where they were, keeping the pin where it was on them;
    /// a pin with no words stays at its point. Nil when its words aren't on the screen any more (Unplaced).
    public static func place(_ a: CommentAnchor, boxes: [Box]) -> CGPoint? {
        let point = CGPoint(x: a.x, y: a.y)
        // An Android element: by its id, the one nearest where it was. A list's rows share an id, so a pin with words
        // takes only one with the same words (its own, or a label inside it); one with none (an icon), by the id alone.
        if let id = a.selector, let was = a.frame {
            let origin = CGPoint(x: was.x, y: was.y)
            let name = a.name ?? ""
            let says = { (b: Box) in words(b, boxes) == name || (b.text.isEmpty && boxes.contains { $0.text == name && b.rect.contains($0.rect) }) }
            let same = boxes.filter { $0.id == id && (name.isEmpty || says($0)) }
            if let box = same.min(by: { distance($0.rect.origin, origin) < distance($1.rect.origin, origin) }) {
                return CGPoint(x: box.rect.minX + (point.x - origin.x), y: box.rect.minY + (point.y - origin.y))
            }
        }
        guard let name = a.name, !name.isEmpty else { return a.selector == nil ? point : nil }
        // Its own words, or a control with none of its own named by the labels inside it (a row of a list).
        var same = boxes.filter { $0.text == name }
        if same.isEmpty { same = boxes.filter { $0.clickable && $0.text.isEmpty && words($0, boxes) == name } }
        let matches = same.isEmpty ? boxes.filter { $0.text.localizedCaseInsensitiveCompare(name) == .orderedSame } : same
        let was = a.frame.map { CGPoint(x: $0.x, y: $0.y) } ?? point
        guard let box = matches.min(by: { distance($0.rect.origin, was) < distance($1.rect.origin, was) }) else { return nil }
        return CGPoint(x: box.rect.minX + (point.x - was.x), y: box.rect.minY + (point.y - was.y))
    }

    /// A box's words: its own, or for a control with none, the first three labels inside it.
    private static func words(_ b: Box, _ boxes: [Box]) -> String {
        guard b.text.isEmpty else { return b.text }
        return boxes.filter { !$0.text.isEmpty && b.rect.contains($0.rect) }.prefix(3).map(\.text).joined(separator: " ")
    }

    private static func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(a.x - b.x, a.y - b.y) }
    private static func area(_ b: Box) -> CGFloat { b.rect.width * b.rect.height }
    private static func clamp(_ v: CGFloat) -> CGFloat { min(1, max(0, v)) }
}

/// An Android screen's layout, from `uiautomator dump` (docs/spec/71 C5, as the engine's `elementAt` reads it): every
/// element with words (text or content-desc) or that takes a click, as boxes in fractions of the screen `size` (in
/// pixels, as the screen shows, turned). A control's own box has no words when its label is an element of its own.
public enum AndroidLayout {
    public static func boxes(_ xml: String, size: CGSize) -> [ScreenAnchors.Box] {
        guard size.width > 0, size.height > 0 else { return [] }
        struct Node { var words: String; var id: String?; var role: String?; var clickable: Bool; var box: CGRect }
        var nodes: [Node] = []
        for m in xml.matches(of: /<node\b([^>]*)>?/) {
            let attrs = String(m.1)
            func attr(_ name: String) -> String {
                guard let r = attrs.firstMatch(of: try! Regex("\\b\(name)=\"([^\"]*)\"")), let v = r.output[1].substring else { return "" }
                return String(v).replacingOccurrences(of: "&quot;", with: "\"").replacingOccurrences(of: "&apos;", with: "'").replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&gt;", with: ">").replacingOccurrences(of: "&amp;", with: "&")
            }
            guard let b = attr("bounds").wholeMatch(of: /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/), let x1 = Double(b.1), let y1 = Double(b.2), let x2 = Double(b.3), let y2 = Double(b.4) else { continue }
            let words = (attr("text").isEmpty ? attr("content-desc") : attr("text")).trimmingCharacters(in: .whitespacesAndNewlines)
            let id = attr("resource-id"), kind = attr("class").split(separator: ".").last.map(String.init)
            nodes.append(Node(words: words, id: id.isEmpty ? nil : id, role: kind, clickable: attr("clickable") == "true", box: CGRect(x: x1, y: y1, width: x2 - x1, height: y2 - y1)))
        }
        return nodes.compactMap { n in
            guard !n.words.isEmpty || n.clickable else { return nil }
            let r = CGRect(x: n.box.minX / size.width, y: n.box.minY / size.height, width: n.box.width / size.width, height: n.box.height / size.height)
            return ScreenAnchors.Box(text: n.words, rect: r, id: n.id, role: n.role, clickable: n.clickable)
        }
    }
}
