# 48 · Computer use: build or integrate, and the cloud

Status: draft 2026-12-12; **decided by the user the same day: §7's six questions (A, the card; the rest as
recommended)**; nothing built. It reopens two things around
[23-computer-use.md](23-computer-use.md) (the design, decided 2026-12-01) and the U0 spike
([spikes/u0](../spikes/u0/README.md), "our own layer over Apple's APIs"):

1. **Implement or integrate?** Re-weighed with what changed since 2026-12-01 (§2–§3).
2. **Computer use in the cloud**, which 30 §4.4 (CT4) left for later: what it can mean, and where each kind
   runs, on Cloudflare or on a Piopio Server (§4–§5).

The UI options (how it looks while it works, the shared moments, Settings, and the cloud) are drawn in
[docs/design/computer-use/Options.html](../design/computer-use/Options.html).

Facts were read on 2026-12-12; third-party prices are marked as such. Sources in §8.

## 1. The answer in short

- **Mac: keep our own layer (U0 holds), but borrow from Peekaboo instead of only "taking its approach".** No
  library does Piopio's hard part, which is the policy (grants per app, the never list, Piopio's own windows, secure
  fields, stop on your input). The mechanics left over are small and already half-written in the U0 probe.
- **New and urgent: macOS 27.3 changes the Accessibility permission** (§2.1). U1's permission work must be designed
  for it, and U0's battery re-run on 27.3, before anything else is built.
- **Cloud, three different things** (§4): a cloud agent using **your Mac** (through the Mac Bridge, attended), using
  **a computer of its own** (a Linux desktop in your cloud, unattended), or using **a website** (that's the browser,
  already planned: Browser Run or Chromium on the server). Most "cloud computer use" asks are really the third.
- **For a computer of its own, integrate, don't build:** an open-source Linux desktop image (Xvfb, a light window
  manager, noVNC, xdotool), driven by the same `computer_*` tools. **On the Piopio Server first** (a sidecar
  container, a disk that stays); **Cloudflare Containers second** (works, but the disk is fresh after sleep, so
  sign-ins don't stay). Hosted desktop services are a new destination for your data and stay out by default.

## 2. What changed since U0 (2026-12-01)

### 2.1 macOS 27.3 splits the Accessibility permission
From Apple's support note and TidBITS (2026-12-08); 27.3 is in beta or RC, not confirmed shipped:

- Apps that **control other apps** through the accessibility API move to a new permission, **System & App
  Protection Override**. The old "Accessibility" list keeps only apps with an Apple-granted designation (screen
  readers and the like); you can't add apps to it any more.
- The override can be **scoped to chosen apps**, each **Ask First** or **At Any Time**. Granting it for every app
  takes five red confirmations and a password.
- **A menu-bar indicator** shows whenever one app is controlling another.
- Developers report that `AXIsProcessTrusted` no longer prompts and answers true if *any* app is allowed;
  `kAXTrustedCheckOptionTargetBundleIdentifier` and `CGPreflightPostEventAccess()` are the suggested checks
  (unconfirmed). `CGRequestScreenCaptureAccess()` stops prompting too: people add the app with + in System Settings.
  At least two apps that drive other apps broke on beta 2.

**What it means for 23:** mostly good news. macOS now does what CU4 wanted (a grant per app), and the indicator
backs up our pill. But:
- 23 §4.1 ("Accessibility and Screen Recording, asked once") is out of date: the first-run sheet must send people to
  the override, explain **Choose Apps** (and why not "every app"), and keep Screen Recording as a manual + step.
- Piopio's own grants (23 §4.4) and macOS's per-app scope must agree. Proposal: Piopio's grant comes first; when
  macOS hasn't scoped that app yet, the grant card says so and opens the right pane. Piopio never asks for "every app".
- "Ask First" at the macOS level would interrupt every stretch of work with a system prompt; the sheet should
  recommend **At Any Time** for apps you've allowed in Piopio, with Piopio's own levels doing the asking.
- Trust is checked **per target app**, not with `AXIsProcessTrusted()`.
- **U0's 14 of 15 was on 27.2.** Re-run the probe on 27.3 before U1.

**Read on this Mac's 27.3 (build 26C62), 2026-12-16 (U0b, first half).** From Apple's own SDK header (the Command
Line Tools' 27.3 SDK; Xcode 27.2's doesn't have it) and System Settings' strings, not reports:

- `kAXTrustedCheckOptionTargetBundleIdentifier` (a bundle id or an array) answers whether this process may control
  **every listed app**; with `kAXTrustedCheckOptionPrompt` macOS **asks the user about those apps only**.
  `kAXTrustedCheckTargetAllApplications` asks about every app. `AXIsProcessTrusted()` is true if *any* app is allowed.
  The result is advisory: an app can still refuse a request with `kAXErrorAPIDisabled`. Asking about one app no longer
  crashes (it did on 27.2).
- The pane is **System & App Protection Override** (Spanish: "Anulación de las protecciones del sistema y las apps"),
  TCC service `kTCCServiceAccessibilityPerTarget`. The old anchor `Privacy_Accessibility` belongs to it; the
  remaining "Accessibility" list, for designated apps only, is `Privacy_AccessibilityApps`.
- Per app: **Always** or **Ask First** (not "At Any Time" as reported), plus a global switch, "Control Your Entire Mac
  and All Apps", behind a risk warning. Apps that asked and were refused show under **Recently Requested** in its +
  menu. Only apps with a bundle id can be chosen. A Live Activity is optional; the menu-bar indicator always shows.

**Built from it (2026-12-16):** `ComputerReader.trusted(for:)`, `trustedForAll`, `requestTrust(for:)` and `perApp`,
with the keys looked up at runtime. Reading and acting check macOS for **that app** after Piopio's own grant, and the
first refusal asks macOS about that one app (at most once a minute). Settings › Computer use and the first-run sheet
say "Control apps, app by app" on 27.3, and each app Piopio may use shows whether macOS allows it, with **Allow in
macOS…**. Piopio never asks for every app.

**Still to try (U0b's second half, needs the user at System Settings):** what macOS's prompt for one app looks like;
whether beside-you actions (presses, keys posted to the process) and pictures work with only that app allowed; what
Ask First does on each action; the indicator's words. Steps in [spikes/u0](../spikes/u0/README.md#u0b--again-on-macos-273).

### 2.2 The open-source options moved

| | Then (spike 11, U0) | Now (2026-12-12) |
|---|---|---|
| **Peekaboo** | MIT, Swift, kit "to check" | v4.9.11 (2026-12-06), ~5.6k stars. `PeekabooAutomationKit` and friends are **SwiftPM library products** (macOS 14+, Swift 6.2), pinning `AXorcist` 0.2.4. Background delivery: targeted input goes to a process when it can resolve one; app-only and targetless key chords need the app in front, the same line U0 found |
| **Cua Driver** | MCP or Python/TS SDKs, no Swift | **Rewritten in Rust** (`cua-driver-rs` v0.73.7, 2026-12-08), ~35.5k stars, MIT (an optional perception add-on has AGPL parts). An **in-process TypeScript SDK** (`@trycua/cua-driver`, UniFFI over a C ABI) and an **`EmbeddedCuaDriverHost`** that lets a host .app spawn a private daemon inheriting the app's permissions. Background actions "when the app and platform support it"; some scrolls and drags, minimized windows and HID-only apps are refused. Still no Swift SDK |
| **Lume** | macOS VMs, "later" | v0.10.0, MIT, CLI over Virtualization.framework. Cua's hosted cloud **ended 2026-10-18** |
| **Others** | small MCP servers | Open Computer Use (Swift, MIT, ~3.2k, active). browser-use's macOS-use is archived. Nothing from Apple for third-party agents beyond App Intents (WWDC26's MCP support is Xcode's) |

## 3. Mac: implement or integrate

### 3.1 The options

| | Option | What it is | For | Against |
|---|---|---|---|---|
| **M1** | **Our own layer** (U0's decision) | Swift in the app over `AXUIElement`, `CGEventPostToPid`, ScreenCaptureKit; reached through `app.tool` | Every line runs with the app's most powerful permissions, and we can read it all. The policy lives next to the mechanics. Nothing to update when someone else changes. U0 showed Apple's APIs suffice | We find the edge cases ourselves (menus, sheets, Chromium apps, the 27.3 permission) |
| M2 | Embed `PeekabooAutomationKit` | A Swift package in the app | Same language; years of edge cases (element detection, menus, dialogs, windows across Spaces); MIT | A big dependency (and `AXorcist`) running with Accessibility and Screen Recording; its model (whole screen, its own element ids) to bend to ours (one app, our refs, the never list); Swift 6.2 tools pinned by someone else; a supply-chain surface the security plan (2.6) just narrowed |
| M3 | Embed Cua Driver from the engine | The TS SDK in the Node engine, `EmbeddedCuaDriverHost` in the app | Cross-platform (a future Windows or Linux Piopio, and the same driver for a cloud desktop); background actions maintained by a large project | A Rust runtime and a daemon inside the app; the engine (Node) holding the actions while the app holds the permissions and must still enforce the never list and secure fields (23 §7: "the app enforces what only it can see"), so the policy splits across two processes and a third party; mechanism of background delivery undocumented |
| M4 | Peekaboo or Cua as an MCP server | Settings › MCP servers, nothing built | Free today, for Build sessions and chats with "Also in Chat" | No grants, no never list, no pill: fine for a power user's own tests, not the product |
| M5 | Provider-native tools (Anthropic's toolset, OpenAI's `computer`) | A different *schema* for the model, not a different executor | Models trained on it may do better | pi-ai 1.10.0 has no support, and **OpenRouter rejects Anthropic's computer tools**; it would need a Piopio-side adapter per provider, against "stay close to pi". Orthogonal to M1–M3: any of them can execute these calls later |

### 3.2 What M1 costs

The U0 probe (375 lines) already reads maps, presses, sets values, chooses menu items, posts keys and takes one
window's picture. What's left for U1–U3, roughly:

| Module | Does | Borrow from |
|---|---|---|
| Map | Read in stages, prune to what's visible, refs that survive small changes, `AXManualAccessibility` for Chromium apps | Peekaboo's element detection (MIT: copy small parts with its notice) |
| Act | Press, set, menu path, keys and clicks posted to the process; full control with the app in front | Peekaboo's background-delivery rules; Cua's list of what can't be done in the background |
| See | ScreenCaptureKit for one app's windows, scaled; coordinates mapped back (Retina, several displays) | — |
| Guard | The never list by bundle id, Piopio's own windows, secure fields, system dialogs, lock and fast user switching, your input stopping full control; the 27.3 permission checks per app | — (this is Piopio's alone) |
| Engine | The `computer` tool group, grants and levels, step budget, the transcript steps | 22's browser tools, which have the same shape |

Guard and Engine are most of the work and exist in every option. That's why M2 and M3 save less than they seem to.

### 3.3 Recommendation

**M1, borrowing more actively:** read Peekaboo's and Cua's sources for each tricky case (menus, sheets,
Chromium, background clicks) before writing ours, and copy small MIT pieces with their notice where it's cleaner
than rewriting. Keep **M4 as the baseline** for U2's ten real tasks: the same tasks through Peekaboo's MCP server and
through ours, so we know whether ours is behind. **Revisit M3 only if Piopio goes cross-platform**, or if U2 shows
background delivery fails where Cua's works.

## 4. Cloud: what "computer use in the cloud" can mean

| | The agent needs | Example | Answer |
|---|---|---|---|
| **C1 · Your Mac** | An app only your Mac has, with your files and sign-ins | "Export November from Numbers on the 1st" | Through the Mac Bridge (§5.1). Attended, like 23 CU1 |
| **C2 · A computer of its own** | A desktop app, unattended, with the Mac off | "Download invoices from a supplier portal into a spreadsheet each night"; an app with no API that runs on Linux | A Linux desktop in your cloud (§5.2) |
| **C3 · A website** | Only a browser | "Check the competitors' pricing pages every morning" | **Not computer use:** the browser, already planned (30 §4.2 Browser Run; 33 Chromium on the server). Browser Run now has Live View and a human hand-off (beta) |

Being clear about C3 matters most: it's the most common ask, and it's cheaper and safer in a browser than on a
desktop. The agent's prompt should prefer the browser, and offer the computer only when an app isn't a website.

### 4.1 What about a Mac in the cloud?
Apple's licence allows macOS only on Apple hardware (and at most two extra VMs per Mac). Cloud Macs bill a
**24-hour minimum** (AWS EC2 Mac; Scaleway's M4 ~€0.22/h or ~€149/month, third-party figures). Not a default. Two
practical forms, both "a Mac of its own":
- **A Mac mini as your Piopio Server** (33 option E): the Mac layer runs there unattended. CU1's reason ("nobody sees
  your real desktop being driven") doesn't hold for a machine dedicated to agents, so it could allow unattended use
  when you say the machine is a server. Question 3.
- **A macOS VM on this Mac** (Lume or Virtualization.framework, 23 §9), for unattended work while the Mac is on.

## 5. Where each runs

### 5.1 C1 · Through your Mac (Worker or Server alike)

- The cloud object calls `computer_*` like any `app.tool`; the Mac Bridge (30 §5) carries it to the Mac, which
  checks grants, the never list and its own levels exactly as for a local conversation. Nothing new in the cloud.
- **Attended:** the Mac must be unlocked and Piopio open (CU1). Otherwise the step parks with `needs your Mac`, shows
  in Needs you and on the phone, and runs when the Mac is back (Options.html, Cloud A).
- **Grants:** an agent's own (Setup › What it can use › Computer, with its apps), the same as a Mac agent's. A first
  use asks on the Mac and the phone; approving on the phone while the Mac is unlocked is allowed, and the pill and
  macOS 27.3's indicator still show on the Mac.
- **Cost:** none beyond what's built. **Depends on:** U2 and the Mac Bridge (30 §5, not built).

### 5.2 C2 · A computer of its own

**The stack** (integrate, not build): a container with Xvfb (or Xvnc), a light window manager, the apps (Chromium,
an office suite, whatever the agent needs), x11vnc and websockify/noVNC for watching, xdotool for input, and AT-SPI
for an accessibility map where Linux apps expose one. Starting points:

| Base | Licence | Notes |
|---|---|---|
| **Anthropic's computer-use demo** | MIT | Xvfb, Mutter, Tint2, x11vnc, noVNC. Small and readable; the best base for our image |
| linuxserver/webtop | GPL-3.0 | A full desktop with WebRTC streaming (Selkies); heavier; GPL is fine as a separate image but we'd rather not ship it |
| E2B Desktop | Apache-2.0 | Good template, but self-hosting E2B needs KVM and Terraform: too heavy for a 4 GB server |
| ozwell-computer | — | A working Xvfb desktop on Cloudflare Containers (proof that §5.2's Cloudflare row works, 2026-12) |

**Inside it, a small driver of ours** (TypeScript, in the engine's image) maps the same `computer_*` tools:
`computer_see` from AT-SPI plus a screenshot, `computer_press` and `_set` through AT-SPI where possible,
`_click`, `_type`, `_key` through xdotool. Linux accessibility is patchier than macOS's, so **a vision model is
needed** and coordinates are the common path, not the fallback. There's no "beside you" here: the whole desktop is
the agent's, so everything is full control, and nobody's pointer is taken.

**Watching and taking over:** the step card (design option A, chosen) shows the latest frame like any other
picture. A cloud computer has no window on your screen, so its card adds **Watch**, which opens the noVNC stream
in a window on demand (WebKit, as the browser). **Watch** is view-only; **Take over** sends your input and pauses the agent until you hand back, which is how you
sign in to something there (hand-offs, 22 §4.3).

**Where it runs:**

| | Piopio Server (33) | Cloudflare Containers | Hosted (E2B, Daytona…) |
|---|---|---|---|
| How | A second container beside the engine (one compose file), started on demand, stopped after idle | The AgentDO starts a container per agent (Containers or Sandbox SDK), with `sleepAfter` | Their API with your key |
| Disk | **Stays:** sign-ins, downloads and installed apps persist | **Fresh after sleep:** sign-ins and profiles lost unless synced to R2 and back | Theirs |
| Size | ~0.25 GB idle, ~0.9 GB with a browser tab, ~1.6 GB worst (measured by ozwell); plan 2–3 GB, so **one desktop on the default 4 GB server** | standard-1 (4 GiB) is enough; sizes up to standard-4 (4 vCPU, 12 GiB) | 2 vCPU / 4 GiB typical |
| Cost | Included in the server | Memory $0.0000025/GiB-s, CPU $0.00002/vCPU-s while active; Workers Paid includes 25 GiB-h and 375 vCPU-min a month; a third party measured ~$0.07–0.14/h on standard-2 | ~$0.17/h at 2 vCPU/4 GiB (third-party figures) |
| Fits Piopio's rules | Yes: your machine (X1, local by default) | Yes: your account | **No by default:** a new destination for screen contents and sign-ins |
| Work | The image, the driver, the pane | The same, plus wiring the container to the DO, R2 profile sync, and the stream through the Worker | An adapter per provider |

Cloudflare **removed the Sandbox SDK's built-in desktop in 0.10.2** (deprecated 2026-06-09, "low adoption"; build it
yourself or use Browser Run), so on Cloudflare it's our image either way.

**Safety, beyond 23's rules:**
- The cloud computer holds only what you sign in to there; a Settings line says so ("anything you sign in to there
  stays there") and lists the sites with stored sessions, with **Forget**.
- **Network:** the container's egress follows the agent's network policy (39), so a page on screen can't make it
  fetch your local services.
- **Spend:** an hours cap per month for Cloudflare (like Browser Run's hours in 30 §4.2); on the server, a sleep timer.
- Screen content is untrusted (23 §4.5), the step budget applies, and acting on consequential buttons still asks per
  the agent's level (Off · Asks · Allowed).

## 6. Proposed milestones

Continuing 23 §8 (U0–U4 stay as they are, with U1 starting from §2.1):

| | Scope | You can |
|---|---|---|
| **U0b** | Re-run the probe on macOS 27.3: permission prompts, per-app checks, the indicator, the 14 cases | Know what U1's first-run sheet must say |
| U1–U4 | As 23 §8, UI as 23 §5: the step card in the conversation (design option A, chosen 2026-12-12) | — |
| **U5 · Your Mac from the cloud** (C1) | `computer_*` over the Mac Bridge; parked steps; approvals on the phone | A cloud agent's monthly export from a Mac app, approved on the phone |
| **U6 · A computer of its own, on the Server** (C2) | The desktop image, the Linux driver, Watch and Take over in the pane, Settings › Cloud computer | An agent that works in a desktop app overnight with the Mac off |
| U7 · On Cloudflare | The same image on Containers, profile sync to R2, an hours cap | The same without a server, if people ask |

U5 waits for the Mac Bridge; U6 waits for the Piopio Server (33 is spec only).

## 7. Questions for you

1. **While it works:** the pane beside the conversation (B), the card in the conversation (A, as 23 says), or the
   floating card on the app (C)? **Answered 2026-12-12: A, the card.** B and C stay in Options.html for reference;
   C may come back for "show me how" (40).
2. **Implement or integrate:** keep our own layer and borrow from Peekaboo (M1, recommended), or embed
   `PeekabooAutomationKit` (M2) to go faster? **Answered: M1.** Our own layer, copying small MIT pieces of Peekaboo
   with its notice where they're cleaner; Peekaboo's MCP server is the baseline for U2's ten real tasks.
3. **A Mac that's a server** (a Mac mini as Piopio Server): may agents use it unattended, since it isn't anyone's
   desktop? Or does CU1 (attended only) hold everywhere on macOS? **Answered: unattended only on a Mac you've
   marked as a server**; your own Mac stays attended (CU1).
4. **Cloud order:** C1 (your Mac from the cloud) first, then C2 on the Server, Cloudflare last; or C2 first?
   **Answered: C1 first (U5), then C2 on the Server (U6).**
5. **Cloudflare:** build U7, or say "a computer of its own needs a Piopio Server" and keep Cloudflare to the browser?
   **Answered: not now.** On Cloudflare, the browser only; U7 only if people ask.
6. **Hosted desktops** (E2B, Daytona): never, or an opt-in with your own key, explained as a new destination?
   **Answered: not now** (a new destination for screen contents and sign-ins).

## 8. Not verified, and sources

- macOS 27.3's final behaviour (beta/RC), the exact checks to use, and whether Piopio needs an entitlement.
- Cua Driver's background-delivery mechanism; Peekaboo's kit wasn't built into the app.
- OpenRouter's handling of OpenAI's and Gemini's computer tools (Anthropic's are rejected).
- Third-party prices: E2B, Daytona, Scaleway, the ozwell measurements.
- Nothing was installed or run for this draft.

Sources (read 2026-12-12): Apple support 149699; TidBITS 2026-12-08 (macOS 27.3 permissions); Cap PR #4424;
github.com/steipete/Peekaboo; github.com/trycua/cua and cua.ai docs (platform support, "Cua cloud ended");
github.com/ifuryst/open-codex-computer-use; Cloudflare changelog 2026-06-09 (Sandbox SDK features deprecated);
Cloudflare Containers limits and pricing; Browser Run pricing and changelog; github.com/mieweb/ozwell-computer
issue #84; Anthropic's computer-use tool docs and claude-quickstarts computer-use-demo; OpenAI's computer-use guide;
Google's computer-use docs; OpenRouter's Claude 5.5 migration guide; npm `@earendil-works/pi-ai` 1.10.0;
github.com/e2b-dev/desktop; github.com/daytonaio/daytona (archived 2026-06); github.com/linuxserver/docker-webtop;
AWS EC2 Mac FAQ.
