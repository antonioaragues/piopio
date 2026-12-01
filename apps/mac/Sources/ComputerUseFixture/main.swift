import AppKit

// Spike U0 (docs/spec/23 §8, docs/spikes/u0): a small app with known controls, for ComputerUseProbe to act on and
// check. Every control reports what reached it in a label the probe reads back through accessibility, so "did the
// press arrive while the app was in the background" has an answer that doesn't depend on looking at pixels.
//
//   Count: N         "Add one" adds 1; Actions › Add ten (⌘K) adds 10; Actions › Reset count sets 0
//   Name             a text field; Password, a secure field
//   Gift wrap        a checkbox; Size, a pop-up (S, M, L)
//   Delete all…      a sheet "Delete 212 items?" whose default button is "Delete 212 Items"
//   Canvas           counts clicks and drags (only pointer events reach it: no accessibility action)

@MainActor
final class Fixture: NSObject, NSApplicationDelegate, NSWindowDelegate {
    var window: NSWindow!
    let count = NSTextField(labelWithString: "Count: 0")
    let canvasLabel = NSTextField(labelWithString: "Canvas: 0 clicks, 0 drags")
    let events = NSTextField(labelWithString: "Last: none")
    var value = 0 { didSet { count.stringValue = "Count: \(value)" } }

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        let name = NSTextField(string: "")
        name.placeholderString = "Name"
        name.setAccessibilityLabel("Name")
        let password = NSSecureTextField(string: "hunter2")
        password.setAccessibilityLabel("Password")
        let gift = NSButton(checkboxWithTitle: "Gift wrap", target: self, action: #selector(toggled(_:)))
        let size = NSPopUpButton(frame: .zero, pullsDown: false)
        size.addItems(withTitles: ["S", "M", "L"])
        size.setAccessibilityLabel("Size")
        size.target = self
        size.action = #selector(sized(_:))
        let add = NSButton(title: "Add one", target: self, action: #selector(addOne))
        let delete = NSButton(title: "Delete all…", target: self, action: #selector(deleteAll))
        let canvas = Canvas { [weak self] clicks, drags in self?.canvasLabel.stringValue = "Canvas: \(clicks) clicks, \(drags) drags" }
        canvas.setAccessibilityLabel("Canvas")
        canvas.translatesAutoresizingMaskIntoConstraints = false
        canvas.heightAnchor.constraint(equalToConstant: 120).isActive = true
        canvas.widthAnchor.constraint(equalToConstant: 360).isActive = true
        for label in [count, canvasLabel, events] { label.setAccessibilityIdentifier(label === count ? "count" : label === canvasLabel ? "canvas-state" : "last-event") }
        let stack = NSStackView(views: [count, add, name, password, gift, size, delete, canvas, canvasLabel, events])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 10
        stack.edgeInsets = NSEdgeInsets(top: 16, left: 16, bottom: 16, right: 16)
        window = NSWindow(contentRect: NSRect(x: 200, y: 200, width: 400, height: 520), styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
        window.title = "Computer Use Fixture"
        window.contentView = stack
        window.delegate = self
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    func windowWillClose(_ notification: Notification) { NSApp.terminate(nil) }

    private func buildMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        appItem.submenu = NSMenu()
        appItem.submenu!.addItem(withTitle: "Quit Fixture", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        main.addItem(appItem)
        let actions = NSMenuItem()
        actions.submenu = NSMenu(title: "Actions")
        actions.submenu!.addItem(withTitle: "Reset count", action: #selector(reset), keyEquivalent: "").target = self
        actions.submenu!.addItem(withTitle: "Add ten", action: #selector(addTen), keyEquivalent: "k").target = self
        main.addItem(actions)
        NSApp.mainMenu = main
    }

    private func note(_ what: String) { events.stringValue = "Last: \(what)" }

    @objc func addOne() { value += 1; note("Add one") }
    @objc func addTen() { value += 10; note("Add ten") }
    @objc func reset() { value = 0; note("Reset count") }
    @objc func toggled(_ sender: NSButton) { note("Gift wrap \(sender.state == .on ? "on" : "off")") }
    @objc func sized(_ sender: NSPopUpButton) { note("Size \(sender.titleOfSelectedItem ?? "?")") }

    @objc func deleteAll() {
        let alert = NSAlert()
        alert.messageText = "Delete 212 items?"
        alert.informativeText = "This can't be undone."
        alert.addButton(withTitle: "Delete 212 Items")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { [weak self] response in
            self?.note(response == .alertFirstButtonReturn ? "Deleted" : "Cancelled delete")
        }
    }
}

/// Counts clicks and drags: only pointer events reach it.
final class Canvas: NSView {
    private var clicks = 0
    private var drags = 0
    private var dragging = false
    private let changed: (Int, Int) -> Void

    init(changed: @escaping (Int, Int) -> Void) {
        self.changed = changed
        super.init(frame: .zero)
        wantsLayer = true
        layer?.backgroundColor = NSColor.systemGray.withAlphaComponent(0.2).cgColor
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override func mouseDown(with event: NSEvent) { dragging = false }
    override func mouseDragged(with event: NSEvent) { dragging = true }
    override func mouseUp(with event: NSEvent) {
        if dragging { drags += 1 } else { clicks += 1 }
        changed(clicks, drags)
    }
    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .group }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = Fixture()
app.delegate = delegate
app.run()
