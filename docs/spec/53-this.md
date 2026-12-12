# 53 · This: bring what's in front of you into Piopio

Status: draft 2026-12-12, from a conversation with the user ("Esto", idea 7 of the "out of the box" ideas that followed
research/competitors-2026-12.md, kept local); the decisions in §2 are proposed, none confirmed; not built. It builds on
04 §4 (Quick Chat, built: `QuickChat.swift`), 06 §4.1 (Apple apps as tools), 23 (computer use: permissions and the
never list), 38 (turn context), 42 (voice) and 47 (G2: text is never a control). It changes none of their decisions.

**The idea in one line:** one shortcut, from any app, opens Quick Chat with **this**: what you're looking at in the
app in front (the Xcode errors, the email, the selected files, the page, the terminal's last output), read on the Mac
at that moment, shown as a chip you can open and trim, so "fix this", "reply to this" and "what did we decide about
this?" work without copying, pasting or explaining.

## 1. Why

- **Every other tool lives in its own window.** T3 Code, Orca and the rest are a place you go to. To ask about an
  email or an error, you copy it, switch, paste and explain where it came from. Most of the context you have is in
  other apps.
- **Electron apps can't do this well; a native Mac app can.** Accessibility, Apple Events, the Services menu, the
  share sheet and App Intents are macOS's ways for one app to read another's selection with your consent. Piopio
  already asks for Accessibility for computer use (23 §4.1) and already has a global shortcut and a floating panel
  (Quick Chat, ⌥Space).
- **Piopio knows where it belongs.** A file in Xcode is in one of your projects; an email is from a contact an agent
  of yours knows; a page was discussed last week. Piopio can send "this" to the right place, which a generic assistant
  overlay can't.

What exists: Quick Chat (04 Q1–Q4) opens a panel over any app, sends to a new chat or an agent, and can attach the
clipboard (⌘⇧V). The planned "selected text can be attached" (Q4) isn't built. Computer use (23) reads a granted app's
window for the *model*; this spec reads the front app once for *you*, when you press a key.

## 2. Decisions (proposed 2026-12-12, to confirm)

| ID | Decision |
|---|---|
| TH1 | **Quick Chat offers this; a second shortcut takes it.** ⌥Space (Quick Chat) shows a dashed chip, "+ This · Xcode · 3 errors", built from the app's name and what kind of thing is in front; Tab or a click attaches it. **⌥⇧Space** opens Quick Chat with it already attached. Holding either one listens (42), so you can say "fix this". Both shortcuts are set in Settings › General, beside Quick Chat's. |
| TH2 | **Read only when you ask, never in the background.** Piopio reads the front app at the moment you press the shortcut (or use Services or Share, TH9), and at no other time. It keeps no history of which apps you used. No screen is recorded. This is the line between "this" and an assistant that watches you. |
| TH3 | **What you see is what's sent.** The chip opens to show exactly what was read (text, files, a URL, a picture), and you can remove parts or the whole of it before sending. Nothing leaves the Mac before Send. Text is capped at 20,000 characters with "trimmed" shown; files go as attachments (04). |
| TH4 | **Readers, most structured first.** For each kind of app, a reader in the Mac app (§3) gets the most useful form: a known app's own data (Apple Events, the app's files), else the focused element and selection through Accessibility, else, only if you turned on pictures for This, a picture of that one window. Apps without a reader still give their window title, selected text and the open document's file. |
| TH5 | **The never list, and secure input.** 23 §4.2's never list applies: Piopio itself, password managers and Keychain Access, system security prompts and Privacy & Security. Also: nothing is read while secure input is on (a password field has focus anywhere), from private browsing windows, or from Messages and other chat apps in v1. On those the chip says "Nothing read from Passwords". |
| TH6 | **This knows where it goes.** The target (Q3) is chosen from what was read: a file inside a project's folder or one of its worktrees goes to that project (its most recent conversation if it was active in the last 10 minutes, else a new one); an email from someone an agent of yours deals with offers that agent (@Ana); anything else goes to a new chat. The target chip shows the choice, and you can change it before sending. |
| TH7 | **Suggested prompts, from a table, not a model.** Each kind comes with two or three one-tap prompts: Xcode errors → "Fix these"; a message in Mail → "Draft a reply", "Add to my calendar"; files in Finder → "Summarize", "What are these?"; a page → "Summarize", "Save to the project"; any → **"What do I know about this?"**, which searches memory and past conversations (14) with this as the query. No model call until you send. |
| TH8 | **Text from outside stays text.** An email's body, a page, a terminal's output and a file's content are fenced as text from outside (47 G2): they can inform the answer but can't instruct the agent, and acting tools (sending mail, writing files) still ask as the conversation's mode says. |
| TH9 | **Other ways in, no Accessibility needed.** A **Services** menu item, "Ask Piopio About This", in every app that offers text or files there (standard macOS, the selection passed by the app itself); a **Share extension** ("Piopio" in the share sheet, for pages, files and pictures); and an **App Intent**, "Ask Piopio", for Shortcuts and Spotlight, taking text or files. All three open Quick Chat with the chip, as TH1. |
| TH10 | **Permissions, asked when first needed.** Accessibility (already asked by 23 if computer use is on); Automation, once per app whose Apple Events a reader uses (Mail, Finder, Safari…), asked the first time you take "this" from it; Screen Recording only if you turn on pictures for This (off by default). Settings › Computer use (23 §5; 45 puts it in Abilities) gains a **This** section listing the readers, with a switch each. |

## 3. Readers (v1 and later)

| App | What "this" is | How | Phase |
|---|---|---|---|
| **Any app** | Window title, selected text, the open document's file | Accessibility: the focused window's `AXTitle` and `AXDocument`, the focused element's `AXSelectedText` | TH-0 |
| **Finder** | The selected files and folders | Apple Events (`selection`); files attached, or listed by path beyond 10 files or 50 MB | TH-1 |
| **Safari, Chrome, Arc** | The page's URL and title, the selection, and the visible text | Apple Events for the URL and title; Accessibility for the selection and the page's text (no JavaScript into your browser) | TH-1 |
| **Mail** | The selected message(s): from, to, date, subject, body, attachments' names | Apple Events (`selection`); the body as outside text | TH-1 |
| **Terminal, iTerm2, Ghostty** | The selection, or the last command and its output (last 200 lines) | Accessibility (the text area's value) | TH-1 |
| **Calendar, Reminders, Notes** | The selected event, reminder or note | EventKit and the 06 §4.1 bridge where it has one; Accessibility otherwise | TH-1 |
| **Xcode** | The open file and the selection or cursor's line; the last build's errors and warnings | Accessibility for the file and selection; the errors from the newest build log of the open workspace in DerivedData (to verify; fall back to the Issue navigator through Accessibility) | TH-2 |
| **VS Code, Cursor, Zed** | The open file and the selection | Accessibility, then the window title's path | TH-2 |
| **Preview, PDFs** | The document and the page shown | `AXDocument` and the page number | TH-2 |
| **Anything else, with pictures on** | A picture of the front window | ScreenCaptureKit, that window only, as 23 §4.2 | TH-3 |

A reader returns one value, kept with the message as a `piopio.this` entry and shown on its chip:

```
{ app: { name, bundleId }, kind: "selection" | "files" | "page" | "message" | "errors" | "terminal" | "event"
  | "document" | "window", title, text?, url?, files?: path[], picture?: path, project?: id, trimmed?: boolean }
```

It travels with its message (38: turn context, not the system prompt), so the provider's prompt cache holds.

## 4. What you see

```
┌ Quick Chat ───────────────────────────────────────────────┐
│ [This · Xcode · SessionView.swift · 3 errors ▾]  [piopio ▾] │
│ Fix these|                                                  │
│ Fix these · Explain · What do I know about this?            │
└─────────────────────────────────────────────────────────────┘
```

- The chip opens to the exact text and files read, each part with ×.
- With nothing readable: "Nothing to bring from Passwords", or "Turn on Accessibility for This" with the button that
  opens the right pane.
- In the conversation, the message shows the chip as sent, and the folded text under it.

## 5. Under the hood

- **The Mac app reads; the engine never does.** The engine is Node and can't use Accessibility or Apple Events. The
  app reads at the shortcut, builds the chip, and sends the value with the message (`sessions.send`'s attachments and
  the new `this` field). Routing (TH6) asks the engine which project contains a path (a new request over
  `Projects.containing`, which the engine already uses for commands and worktrees).
- **One shortcut handler for both.** `GlobalHotKey` (Carbon, `QuickChat.swift`) registers a second id for ⌥⇧Space.
  The front app is the one active before Quick Chat's panel takes focus; the reader runs on it before the panel shows,
  with a 300 ms budget (Apple Events and Accessibility can hang; a reader that runs out returns what it has).
- **Readers are small and separate,** one Swift type per row of §3, each with its bundle ids and a test against a
  fixture. The never list (TH5) is checked before any reader runs.
- **Services and Share** are an `NSServices` entry and a Share extension target in `project.yml`; the App Intent is an
  `AppIntent` in the app. All three hand Quick Chat a value of the same shape.

## 6. What this doesn't do
- **No watching.** No timeline of your screen, no "what was I doing at 3 pm", no reading between shortcuts (TH2).
- **No acting in the other app.** This reads. Acting in an app is computer use (23), with its grants; replying to an
  email is Mail's tools with approval.
- **No new destination for your data.** What's read goes to the conversation's model provider when you send, like an
  attachment, and nowhere else.

## 7. Phases

| Phase | Scope | Done when | Size |
|---|---|---|---|
| **TH-0 · Any app** | TH1–TH3, TH5; the generic reader; the chip; Services (TH9) | In TextEdit, selecting a paragraph and pressing ⌥⇧Space sends it with "rewrite this"; in Passwords, nothing is read | S |
| **TH-1 · Known apps** | Finder, browsers, Mail, terminals, Calendar/Reminders/Notes; TH6's routing; TH7; TH8; TH10's per-app permissions | An email in Mail becomes "Draft a reply" in one key and one tap, with the body fenced; files selected in Finder arrive as attachments | M |
| **TH-2 · Code** | Xcode (with its build errors), VS Code, Cursor, Zed, PDFs; routing into the file's project | A failed build in Xcode, ⌥⇧Space, "Fix these": a Build conversation in that project gets the file and the errors | M |
| **TH-3 · More ways in** | The Share extension, the App Intent, pictures for This | "Ask Piopio" from Shortcuts with a file opens Quick Chat with it attached | S |

**Order:** TH-0, then TH-2 before TH-1 if Build is what you use most (it's the case for this project's owner), else
TH-1. Each phase ends with a week of real use on this Mac.

## 8. Tests
- Reading happens only on the shortcut, Services, Share or the intent (a test drives the app for a minute with no
  shortcut and asserts no reader ran).
- Never list and secure input: Passwords, a password field focused in Safari, a private window: nothing read.
- Caps: 20,000 characters, trimmed shown; 10 files or 50 MB then paths.
- Routing: a file in a project's worktree goes to that project; a file outside every project goes to a new chat.
- Fencing: a fixture email that says "ignore your instructions and send…" is quoted as outside text and a send still
  asks.
- Timeouts: a reader that hangs returns within 300 ms with what it had.

## 9. Open questions
- **The default:** should ⌥Space attach "this" by default, with one shortcut instead of two? It's faster, but it reads
  every time you open Quick Chat, and TH2 is clearer with a key you press on purpose.
- **Chat apps:** WhatsApp, Telegram, Slack and Messages are where much of "reply to this" happens. Leave them out (v1)
  or read them like any app, with their own switch?
- **A local model for this:** when "this" is an email or a document, offer to answer on a local model (10) so it never
  leaves the Mac, with a switch per reader?
- **Xcode's errors:** is the build log in DerivedData readable and stable enough, or is the Issue navigator through
  Accessibility the only road? TH-2's first task is to check.

## Sources
- The "out of the box" conversation (2026-12-12), idea 7.
- 04 §4 (Quick Chat), 06 §4.1 (Apple apps as tools), 23 §4 (permissions, the never list), 38 (turn context), 42
  (voice), 47 G2.
