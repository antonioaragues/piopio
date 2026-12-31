# Setting up Piopio

Everything needed to build, run, sign, release and connect Piopio, in one place, so none of it has to be
remembered. Details that already have their own page are linked rather than repeated: [releasing.md](releasing.md),
[ci.md](ci.md), [backup.md](backup.md).

## Where things stand (2026-12-09)

| Piece | State | Section |
|---|---|---|
| Development tools on this Mac | Done | [1](#1-the-mac) |
| Dev builds signed with your team (no Keychain prompts) | Done (`Signing.local.xcconfig`) | [3](#3-signing-development-builds) |
| Background engine reads secrets with the app closed (`piopio-secrets`) | Done on team-signed dev builds and on a Developer ID build (2026-11-29: the signed helper read the real key) | [3](#3-signing-development-builds), [9](#9-releases) |
| Google OAuth app | Registered, **in Testing**; tried with a real account | [7](#7-google-oauth-app) |
| Google agent client (Gmail and Drive over Google's MCP servers) | **Created** 2026-12-10, its Client ID built in; the secret stored in the release Keychain item (`google-agent-client-secret`). **Gmail tested** 2026-12-11 with a real account; Drive not yet | [7.7](#77-the-agent-client-gmail-and-drive-through-googles-mcp-servers) |
| Google's review (so anyone can sign in) | **Pending**: needs a homepage and privacy policy on a verified domain | [7.4](#74-googles-review-pending) |
| Microsoft OAuth app (Outlook) | **Registered** (2026-12-09); its client ID is built in. **Tested** 2026-12-10 with a real Outlook.com account | [8](#8-microsoft-oauth-app) |
| GitHub OAuth app (sign in by device code) | **Registered** (2026-12-09), device flow on; the client ID is in `github.ts` | [13](#13-github-oauth-app) |
| Developer ID signing | **Done** (2026-11-29): certificate, both App IDs and both profiles; a test release signed and verified | [9](#9-releases) |
| Notarization | **Set 2026-12-11** (`piopio-notary` in the login keychain, checked with `notarytool history`) | [9](#9-releases) |
| Sparkle updates (key and feed URL) | **Set 2026-12-11**: key in the login keychain, feed on GitHub Releases (defaults in `scripts/release.sh`) | [9](#9-releases) |
| Self-hosted CI runner for the Swift jobs | See [ci.md](ci.md) | [10](#10-ci) |
| Website (piopio.app) | **Built** 2026-12-22 in `apps/web`, not deployed: needs `site.json` filled in and the domain on Cloudflare | [16](#16-the-website) |
| Server image on ghcr.io (Rent one, SSH on Linux, the one command) | **Published** 2026-12-14 (`latest`, amd64 + arm64), **public**: pulled signed out and answered. Releases publish their own | [15](#15-the-server-image) |
| Cloudflare OAuth client (Continue with Cloudflare) | **Registered 2026-12-13, private**; its Client ID built in (`CLOUDFLARE_CLIENT_ID`). **Tried 2026-12-13** with the owner's account: signed in, deployed, connected. Refresh not checked yet; not public yet | [14](#14-cloudflare-oauth-client) |

Update this table when something changes.

## 1. The Mac

- macOS 27 and Xcode 27, with your Apple account in Xcode › Settings › Accounts.
- Homebrew, then `brew install xcodegen node`. Node must be 22.19 or newer. Dev builds run the engine with
  `/opt/homebrew/bin/node`.
- pnpm 11 via Corepack: `corepack enable`. If `pnpm` isn't on the PATH, `corepack pnpm …` works.
- `gh` (GitHub CLI), signed in, for CI and releases.

## 2. Build and run

```bash
pnpm install
pnpm build
scripts/build-app.sh   # engine + Xcode project (XcodeGen) + Piopio.app (Debug); prints the .app path
```

- The Xcode project isn't committed: `apps/mac/App/project.yml` is the source and `build-app.sh` regenerates it.
- **Swift packages** (Sparkle, SwiftTerm) build only at the revisions pinned in `apps/mac/App/Package.resolved`.
  After changing a package in `project.yml`, run `scripts/generate-project.sh --update`, then `--verify` (each pin
  is still its version's tag upstream; `scripts/release.sh` checks this too), and commit the new pins.
- **Debug builds** run the repo's engine (`packages/engine/dist/main.js`) with Homebrew's Node. **Release builds**
  bundle their own Node and engine. `PIOPIO_BUNDLE_ENGINE=YES` bundles in Debug too.
- **The engine outlives the app** (background mode). After rebuilding the engine, quit the app *and* its engine,
  or the app reconnects to the old one ("Unknown method"). Find it with `pgrep -fl engine/dist/main.js`.
- **Your real data** is in `~/Library/Application Support/Piopio/`. Agents are in `~/Piopio/Agents/`, teams in
  `~/Piopio/Teams/`, and projects anywhere.
- **A throwaway run** uses another data folder. Keep the path short, because the engine's socket path is limited
  to 103 bytes. Set the agent and team folders too:
  ```bash
  home="$(mktemp -d -t piopio)"; PIOPIO_HOME="$home" PIOPIO_AGENTS_DIR="$home/agents" PIOPIO_TEAMS_DIR="$home/teams" PIOPIO_FAUX=1 <path to Piopio.app>/Contents/MacOS/Piopio
  ```
- **The scripted model**: `PIOPIO_FAUX=1` (also in the Xcode scheme) answers without any API key.
- **Engine environment variables** are listed at the top of `packages/engine/src/main.ts`.
- **The command line** (`piopio ask`, roadmap PAR11): a release build carries it at
  `Piopio.app/Contents/Resources/bin/piopio`. Put a link to it on your PATH (no admin password needed):
  ```bash
  mkdir -p ~/.local/bin && ln -sf /Applications/Piopio.app/Contents/Resources/bin/piopio ~/.local/bin/piopio
  ```
  From the repository, `node packages/engine/dist/cli.js ask "…"` does the same. It talks to the running engine,
  and starts the background engine when Keep Piopio running after you quit is on. There's no Settings button for
  the link yet.

**The phone app** (spec 57) needs Xcode's iOS platform (`xcodebuild -downloadPlatform iOS`, about 9 GB) and XcodeGen.
`scripts/build-phone.sh` builds it for the simulator and prints where the app is. Its logic is tested with the
Mac's (`scripts/swift-test.sh`); `scripts/phone-e2e.sh` also runs it against a real server and Mac engine on this machine.

## 3. Signing development builds

Without signing, macOS asks for your password for each secret after every rebuild. Signing with your team stops
that, and secrets move to the data protection keychain.

```bash
scripts/setup-signing.sh <TEAMID>   # writes apps/mac/App/Signing.local.xcconfig (not committed)
scripts/build-app.sh
scripts/setup-signing.sh --remove   # back to ad hoc
```

The Team ID is at developer.apple.com › Membership. One consequence: `security find-generic-password -s Piopio`
no longer sees the app's secrets. Read them through the app.

**The background engine's secrets.** With the app closed, the engine reads secrets through
`Piopio.app/Contents/Helpers/piopio-secrets.app` ([spec 02 §7](spec/02-architecture.md#7-security-model)). It's a
second target (`piopio-secrets` in `project.yml`) with its own bundle ID, `app.piopio.Piopio.secrets`, and the same
signing as the app. Xcode registers that App ID and makes its development profile on the first team-signed build.
The helper only reads. Ad hoc, it has no access group and reads nothing, so the engine waits for the app as before.
Check a build without reading any secret:

```bash
<path to Piopio.app>/Contents/Helpers/piopio-secrets.app/Contents/MacOS/piopio-secrets status; echo $?   # 0: can read, 2: can't
```

The engine finds it through `PIOPIO_SECRETS_HELPER`, which the app and the launcher set. Background mode needs the
bundled engine, so try it on a Release build or with `PIOPIO_BUNDLE_ENGINE=YES`.

## 4. Secrets: where each one lives

| Secret | Where | How it gets there |
|---|---|---|
| OpenRouter key (and other providers) | The app's Keychain | First launch, or Settings › Models |
| Connector sign-ins (Google, Outlook, MCP apps) | The app's Keychain, `connector.<app>.<account>` | Settings › Connectors › Connect |
| A development OAuth client's secret | The app's Keychain, `connector.<app>.clientSecret` | Settings › Connectors › *app* › Developer setup… |
| **Google agent client secret for releases** | Login keychain, service `Piopio release`, account `google-agent-client-secret` | `security add-generic-password -s "Piopio release" -a google-agent-client-secret -w` (it prompts). The old `google-client-secret` item (Calendar's REST client) is no longer read since 2026-12-11 and can be deleted |
| Notarization credentials | Login keychain profile `piopio-notary` | `xcrun notarytool store-credentials` ([releasing.md](releasing.md)) |
| Sparkle EdDSA private key | Login keychain | Sparkle's `generate_keys`. **Back it up**: losing it means installed copies can't update |
| Cloudflare API token (cloud agents) | The app's Keychain | Settings › This Mac & cloud ([spec 30](spec/30-cloud-target.md)) |
| `piopio-cli`'s own OpenRouter key | Login keychain | `apps/mac/.build/debug/piopio-cli key set openrouter` |

Nothing in this table goes in git. The repo is public, so before pushing anything unusual, check it for secrets.

## 5. Tests and checks

```bash
pnpm build && pnpm typecheck
pnpm test              # engine, runtime, policy and cloud (scripted model, no key)
pnpm test:swift        # PiopioKit and PiopioTranscript
scripts/app-smoke.sh   # the app on a scratch folder with the scripted model; saves a snapshot
scripts/recovery-smoke.sh   # failed send and offline backup/restore
```

One engine file: `cd packages/engine && npx vitest run test/<file>.test.ts`.

**Evals of real use** (launch plan §5): real models and the coding agents on a fixture project, checked on the
result. They cost money and are never run on CI: by hand, or nightly. Needs `pnpm build`, Google Chrome,
`OPENROUTER_API_KEY` in the environment for Piopio's own agent, and the agents' CLIs signed in (`claude`, `codex login`,
`agy`). `node packages/engine/test/evals/run.mjs`; see [its README](../packages/engine/test/evals/README.md). Piopio's
own agent hasn't run in the evals yet (the first run had no key in its environment); with `OPENROUTER_API_KEY` set in
your shell:

```bash
node packages/engine/test/evals/run.mjs --runners openrouter:anthropic/claude-haiku-5.5
```

## 6. When something goes wrong

- **App logs:** subsystem `app.piopio` (Keychain choices, failures; never values).
  ```bash
  /usr/bin/log show --last 10m --info --predicate 'subsystem == "app.piopio"'
  ```
  Use `/usr/bin/log`: in zsh, plain `log` is a builtin and prints nothing.
- **Engine log:** `~/Library/Application Support/Piopio/logs/`.
- **What a real model was sent** (tools, reasoning): run the engine in-process from a throwaway vitest file with
  `PIOPIO_ALLOW_ENV_SECRETS=1` and wrap `globalThis.fetch` to save the request body.
- **Screen captures of the app** (`PIOPIO_SNAPSHOT`, `PIOPIO_DEMO_*`) fail silently while the display sleeps.
  Run `caffeinate -du -t 70 &` first. Sheets need `PIOPIO_SNAPSHOT_WINDOW=sheet`.
- **Two copies of the app** share the bundle ID and so share their preferences. Capture from a copy with its own ID
  if your own Debug build is open.

## 7. Google OAuth app

Lets anyone connect Google Calendar without a Google Cloud project of their own ([spec 12](spec/12-connectors.md)).

### 7.1 What's registered

- Google Cloud project **Piopio**. Audience **External**, publishing status **Testing**.
- **Google Calendar API** enabled. Scopes on the consent screen: `openid`, `email`, `calendar.readonly` and
  `calendar.events`. These are "sensitive", which means a review but no security audit.
- A **Desktop app** client, Calendar's, used over REST until 2026-12-11. **Retired:** Calendar now signs in with the
  agent client (7.7), like Gmail and Drive. The old client can be deleted in Google Cloud › Clients once nobody's
  build uses it.
- The agent client's ID is `GOOGLE_AGENT` in `packages/engine/src/connectors/hub.ts`. Its secret is kept out of git:
  release builds take it from `PIOPIO_GOOGLE_AGENT_CLIENT_SECRET` or the login keychain (7.7). A Debug build uses the
  one you entered in Developer setup.
- Desktop clients accept `http://127.0.0.1:<any port>` as the redirect, which is what the engine uses, so there
  are no redirect URIs to register.

### 7.2 How it was set up (to redo it, or for another project)

1. console.cloud.google.com → new project.
2. APIs & Services › Library → enable the API.
3. Google Auth Platform › **Get started** (if the menu isn't there yet), then:
   - **Branding:** name, support email, logo. Homepage, privacy policy and authorized domain come later, for the
     review.
   - **Audience:** External. Add every account that should sign in as a **test user**. Even the project owner
     gets `Error 403: access_denied` without it.
   - **Data access:** the scopes above.
   - **Clients › Create client** → Desktop app. Copy the secret right away.
4. Test it: Settings › Connectors › Google Calendar › **Developer setup…** → paste the agent client's ID and secret
   (7.7) → Sign in.
   - Google warns that it "hasn't verified this app": click Advanced › Go to Piopio.
   - **Tick the calendar boxes.** Google lets users grant each scope separately.

### 7.3 Testing mode limits

- Only test users can sign in (up to 100), and they see the "unverified app" warning.
- **Sign-ins expire after 7 days** with the agent client (Calendar, Gmail, Drive). Connectors then
  show Reconnect, with Google's reason ("Token has been expired or revoked."). Reconnecting works at once since
  2026-12-11; before, the engine kept the ended tokens in memory and asked again in a loop until it restarted.

### 7.4 Google's review (pending)

1. A domain of your own, verified in Google Search Console.
2. A homepage and a privacy policy on that domain. GitHub Pages is enough.
3. Fill them in under Branding and add the domain as authorized.
4. Audience › **Publish app**, then Verification centre. It asks for:
   - why each scope is needed;
   - a YouTube video, which can be unlisted, showing the consent screen and Piopio reading and creating events.

   It usually takes days to a few weeks.

### 7.5 Later scopes

- **Gmail** (`gmail.readonly`, `gmail.modify`, `gmail.compose`) and **Drive** (`drive`, `drive.readonly`,
  `drive.metadata.readonly`) are **restricted**: they need a yearly paid security audit (CASA). Keep them out of
  the Calendar review and submit them in a round of their own. Adding scopes to a verified app only reviews the new
  ones.
- Enabling an API costs nothing and needs no review. Only the scopes on the consent screen are reviewed.
- For Drive in apps, the synced `~/Library/CloudStorage/` folder works today with no OAuth at all.

### 7.6 Rotating the secret

Google Cloud › Clients → the Desktop client → add a new secret, then delete the old one. Then:
```bash
security delete-generic-password -s "Piopio release" -a google-client-secret
security add-generic-password -s "Piopio release" -a google-client-secret -w
```
Finally, update Developer setup in your Debug build.

### 7.7 The agent client: Gmail and Drive through Google's MCP servers

From 2027-02-01, Google expects external AI agents to use its Workspace MCP servers. REST callers drop to the lowest
quota ([research](research/connectors-google-slack-2026-12.md)). Gmail and Google Drive connect that way
(`connectors/google-mcp.ts`). **Google Calendar too, since 2026-12-11** (`connectors/google-calendar.ts`): it keeps
Piopio's own calendar tools, which call the Calendar MCP server's `list_calendars`, `list_events`, `get_event`,
`create_event` and `update_event`. Deleting an event is the one call left on the Calendar API (enabled since 7.1). All
three use the `/mcp/v1` endpoint, where Google can ask the user before an AI tool reads what others own; Piopio shows
the question as an approval card (spec 12 §3). On `/mcp/v1self` Google refused those reads instead.

Google's MCP servers only accept a client marked as an AI agent, and an existing client can't be marked anymore (the
deadline was 2026-11-12). So it's a **second client** in the same project, apart from Calendar's old one (7.1).

1. **APIs** (APIs & Services › Library), enable all of them: Gmail API, **Gmail MCP API**, Google Drive API, **Drive
   MCP API**, Google Calendar API (7.1) and **Calendar MCP API**.
2. **Google Auth Platform › Data Access › Add or remove scopes.** Add `gmail.readonly`, `gmail.compose`,
   `gmail.modify`, `drive.readonly` and `drive.file`. The Gmail scopes and `drive.readonly` are restricted. That's fine
   in Testing, and it's what Google's review (7.4) will look at later.
3. **Clients › Create client:**
   - Application type **Desktop app**, name "Piopio agent".
   - Tick **"Use this client for an AI-powered agent"**.
   - If the checkbox isn't offered for a Desktop app, stop there and note what the page shows: the code expects a
     desktop client (loopback redirect, PKCE, its secret at the token step).
4. Copy the **Client ID** and the **secret**.
5. **Try it:** Settings › Connectors › Gmail › Developer setup… Paste both, then Connect. Do the same for Google
   Drive with the same client. Your account must be a test user (Audience).
6. **Built in (done 2026-12-10):** the Client ID is `GOOGLE_AGENT` in `connectors/hub.ts`, for `gmail`,
   `google-drive` and, since 2026-12-11, `google-calendar`. For release builds, store the secret once; `scripts/bundle-engine.sh` puts it in the engine bundle:
   ```bash
   security add-generic-password -s "Piopio release" -a google-agent-client-secret -w
   ```
   A Debug build runs the engine unbundled, without the secret: there, paste the Client ID and the secret in Developer setup.

A failed sign-in that says the token is invalid usually means step 3's checkbox is off. A 403 from a tool means step
1's MCP API isn't enabled.

## 8. Microsoft OAuth app

For Outlook calendar and mail. Microsoft has no review like Google's. **Registered 2026-12-09** under the owner's
personal account (a free Azure account's Default Directory); the client ID is `outlook` in `BUILT_IN_CLIENTS`
(`packages/engine/src/connectors/hub.ts`).

1. **A directory first.** A personal Microsoft account can't register apps on its own: the portal says the
   account "does not exist in tenant 'Microsoft Services'". Create a free account at azure.microsoft.com/free with
   it. You get a "Default Directory" where you're the admin. It asks for a card and a phone number to verify you,
   and charges nothing unless you upgrade.
   - Don't register it under a company's work account: the app would belong to that company.
2. portal.azure.com → **Microsoft Entra ID › App registrations › New registration**:
   - Name: Piopio.
   - Supported accounts: **any organizational directory and personal Microsoft accounts**. The engine signs in
     through `/common`.
   - Redirect: **Public client/native (mobile & desktop)**, `http://localhost`, and `http://localhost/callback`
     (Authentication › Add URI). Piopio sends `http://localhost:<port>/callback`; Microsoft ignores the port on
     localhost, but the path has to match one that's registered.
3. Copy the **Application (client) ID**. There's no secret: it's a public client with PKCE.
4. **API permissions › Microsoft Graph › Delegated:** `User.Read`, `Calendars.ReadWrite`, `Mail.ReadWrite`,
   `Mail.Send`, `offline_access`, `openid`, `email`. Don't grant admin consent; each user consents at sign-in.
5. **Branding & properties:** logo, homepage, privacy policy.
6. Add the ID to `BUILT_IN_CLIENTS` as `outlook` (done), then connect Outlook in Settings › Connectors with a real
   account. Microsoft's sign-in page shows up for any client ID: only a finished sign-in proves the app and the
   redirect. A redirect that doesn't match says AADSTS50011.
7. **Later: publisher verification.** It's free, through Microsoft's Cloud Partner Program, and needs the domain.
   Without it, many companies block their staff from consenting to the app. Personal accounts aren't affected.
8. **Later scopes**, in the same registration: OneDrive (`Files.Read.All`), SharePoint (`Sites.Read.All`, which
   needs an admin in companies), Teams (`Chat.Read`).

## 9. Releases

All in [releasing.md](releasing.md). The one-time steps:

1. Developer ID certificate. **Done 2026-11-29:** "Developer ID Application: Antonio Aragues", made in the portal
   from a certificate request (Xcode refused it as "Account Holder only" though the membership is an individual one),
   in the login keychain. It expires on 29 December 2027: renew it before then.
2. `piopio-notary` notarization profile. **Done 2026-12-11:** an app-specific password ("Piopio notary") stored with
   `notarytool store-credentials`; `notarytool history --keychain-profile piopio-notary` answers.
3. Developer ID provisioning profiles. **Done 2026-11-29:** App IDs `app.piopio.Piopio` ("Piopio") and
   `app.piopio.Piopio.secrets` ("Piopio Secrets") registered on team `K46S8JRV6S`; profiles "Piopio Developer ID"
   and "Piopio Secrets Developer ID", downloaded as `~/Downloads/Piopio_Developer_ID.provisionprofile` and
   `~/Downloads/Piopio_Secrets_Developer_ID.provisionprofile` (keep them; the portal can download them again).
   Checked with a throwaway `scripts/release.sh 0.0.0`: both bundles signed with their profiles and the access group,
   `codesign --verify --deep --strict` passes, and the signed `piopio-secrets get` read the real OpenRouter key.
4. Sparkle key and feed URL. **Key done 2026-12-11:** in the login keychain, the private key backed up in your password
   manager. Public key `TktR8zzqKCRPt+w/kRxRM21amNxnKamgY8lL7UYs90Q=` (`generate_keys -p` prints it). Feed: the newest
   GitHub release's `appcast.xml`. Both are the Developer ID defaults in `scripts/release.sh`.
6. `scripts/release.env` on this Mac (not committed): the identity, both profiles and the notary profile, so
   `scripts/release.sh --publish <version>` needs nothing else. **Done 2026-12-11.**
5. The Google secret in the keychain (section 4).

Each release: write its section in CHANGELOG.md, commit and push, then

```bash
scripts/release.sh --publish <version>
```

The steps and what the script checks first are in [releasing.md § Each release](releasing.md#each-release).

## 10. CI

GitHub Actions runs the TypeScript checks on every push. The Swift and app jobs run on a self-hosted runner on
this Mac, only for `main`, and only once the repository variable `PIOPIO_SWIFT_CI` is `true`. Registering the
runner is described in [ci.md](ci.md).

## 11. Cloud and channels

- **Cloud agents:** Settings › This Mac & cloud, with one Cloudflare API token made from the "Edit Cloudflare
  Workers" template. Piopio deploys its own Worker. See [spec 30](spec/30-cloud-target.md).
- **Your own server** (Piopio Server, [spec 33](spec/33-piopio-server.md)): the engine on a machine you rent or
  have. The image is published as `ghcr.io/antonioaragues/piopio-server` by the **Server image** workflow (see
  [15](#15-the-server-image)); to build it locally, `scripts/server-image.sh [version]` (Docker with buildx; both
  architectures from one bundle). The connect sheet makes the command for the address you type; by hand, it's
  two containers from one image, Piopio and the workshop where projects' commands run apart from its keys, started by
  the two commands of `dockerRuns` ([rent.ts](../packages/engine/src/host/rent.ts)). `scripts/workshop-check.sh <image>`
  tries them for real on a machine with Docker.

  `docker logs piopio` shows the pairing code and the certificate's fingerprint; `docker exec piopio piopio-server
  pair` makes a new code. On the Mac: Settings › Cloud › Connect… › Your own server, with the address and the code.
  The Mac pins the server's own certificate when it pairs; `PIOPIO_TLS_CERT` and `PIOPIO_TLS_KEY` give it yours
  instead (an iPhone needs an EC one with a named curve, or RSA), and `PIOPIO_SERVER_HTTP=1` serves plain HTTP behind a proxy that does TLS. Without Docker:
  `node <bundle>/server.js` (`PIOPIO_HOME` is its data folder). macOS's own `curl` (LibreSSL) can't talk TLS 1.3
  to it; use `curl --tls-max 1.2 -k https://<address>/v1/health`.
- **Rent one** (Connect… › Your own server › Rent one): a Hetzner Cloud API token with Read & Write. The machine
  pulls `ghcr.io/antonioaragues/piopio-server:<version>` (`latest` from a dev build; `PIOPIO_SERVER_IMAGE` in the
  engine's environment points elsewhere), so the image must be published there first.
- **A machine I have** (over SSH, spec 33 §15): Piopio runs `/usr/bin/ssh` with your own `~/.ssh` config, keys and
  agent, never a password (`BatchMode`); a new host is added to `known_hosts`. Linux needs root or passwordless sudo
  (or a user in the `docker` group) and runs the same image, so it also needs it published. A Mac gets this
  Piopio's own server bundle and Node: in a release they're in the app; in development, build the bundle
  (`node packages/engine/scripts/bundle.mjs <dir>`) and start the app's engine with `PIOPIO_SERVER_BUNDLE=<dir>`
  (and `PIOPIO_SERVER_NODE` for a Node to copy; else the Mac's own Node 22+ is used). On that Mac: Remote Login on
  (System Settings › General › Sharing), port 8443 reachable, and automatic login so it runs after a restart. Its
  log is `~/Library/Logs/Piopio Server.log`, its data `~/.piopio-server`.
- **Chats and Build sessions on the server** (spec 33 §16): Move to Your Server in a conversation's menu. Build
  sessions need a GitHub origin, this Mac able to push to it, and the server signed in to GitHub (Settings › Cloud ›
  GitHub on your server, by device code with Piopio's GitHub app).
- **The server's browser** is Chromium (`PIOPIO_CHROMIUM`; the image has it; on a Mac over SSH, Google Chrome is
  found). **MCP servers on your server** are in Settings › Tools. **Private only** (Settings › Cloud) needs Tailscale
  on this Mac, signed in to the same tailnet, and an auth key (tailscale.com › Settings › Keys, one-off) when the server
  has no Tailscale of its own; `PIOPIO_TAILSCALE` and `PIOPIO_TAILSCALED` point at other binaries.
- **Apps for cloud agents** (spec 30 §15): Settings › Cloud › Connect an App… signs in again in the browser, for the
  cloud; the tokens go to the Worker. Google's apps need Piopio's Google agent client (or yours in Developer setup), as
  on the Mac. The Worker needs Update first (the `/v1/connectors` routes).
- **Build in your Cloudflare account** (spec 30 §18.1): needs Workers Paid and one deploy with containers, which the
  Mac's one-token deploy can't do: in `packages/cloud`, `corepack pnpm build && npx wrangler deploy` (it creates the
  containers application for `BoxDO`; no Docker needed, the box uses Cloudflare's managed image). Then a Build
  session's menu has Move to Your Cloud, and Settings › Cloud has GitHub on your build machine. Tests: `box.test.ts`
  needs Docker (OrbStack) and pulls Cloudflare's egress image (`cloudflare/proxy-everything`) itself.
- **Telegram:** make a bot with @BotFather (`/newbot`) and paste its token in the agent's chat. Piopio connects
  it and answers with a pairing link.

## 12. Backups

Settings › This Mac › Backup. What's included and what isn't (Keychain secrets aren't) is in [backup.md](backup.md).

## 13. GitHub OAuth app

Lets Settings › Connectors › GitHub sign in with GitHub by device code, for people without the GitHub CLI
(docs/spec/05-build G4). Registered on 2026-12-09 under the owner's account.

1. github.com/settings/applications/new (Settings › Developer settings › OAuth Apps › New OAuth App):
   - Application name: Piopio. Homepage URL and callback URL: the repository's URL. The device flow never uses the
     callback, but the form requires one.
   - **Enable Device Flow:** on.
2. Copy the **Client ID** into `GITHUB_CLIENT_ID` in `packages/engine/src/github.ts`. It's public, as the GitHub CLI's
   is. **Don't generate a client secret**: the device flow doesn't use one.
3. The scopes aren't part of the registration: Piopio asks for `repo read:org workflow project` at each sign-in (`project` since 2027-01-01, for Projects boards)
   (`GITHUB_SCOPES`).
4. Optional: a logo on the app's page, shown on GitHub's authorization screen.

To check it's still on without signing in (prints a code that expires unused; `device_flow_disabled` means step 1's
checkbox is off):
```bash
curl -s -X POST https://github.com/login/device/code -H "Accept: application/json" -d client_id=Ov23liHGX8ViuudkZC8j
```

A signed-in `gh` still wins over this sign-in (`gh auth token` first). Someone who signed in through Piopio can see and
revoke it at github.com/settings/applications.

## 14. Cloudflare OAuth client

Lets Settings › Cloud › Connect offer **Continue with Cloudflare**: the browser opens Cloudflare, you sign in and
allow Piopio, and it deploys to your account with nothing pasted (docs/spec/30 §3.3). Until a client ID is set, the app
offers the API token only. Code: `packages/engine/src/cloudflare-oauth.ts`.

**Tried 2026-12-13** (private client, the owner's account): the `http://localhost:8977/callback` redirect works, and the
four scopes deploy the Worker end to end (about 10 s). Still unknown: whether a refresh token comes (Update after the
access token expires says so: it renews, or asks to sign in again).

1. In the Cloudflare dashboard: **Manage Account › OAuth clients › Create** (needs Super Administrator, Administrator
   or OAuth Client Write on the account).
   - Name: Piopio. **Response type: Code.** Grant type: Authorization Code. **Token authentication method: None
     (PKCE)**: a public client, no secret.
   - **Redirect URL:** `http://localhost:8977/callback` (`CLOUDFLARE_REDIRECT_PORT`). If it refuses `localhost`, try
     `http://127.0.0.1:8977/callback` and tell Claude: the code then needs that host.
   - **Scopes** (IDs from `GET /client/v4/oauth/scopes`, read 2026-12-13; `CLOUDFLARE_SCOPES`): Account Settings Read
     (`account-settings.read`), Memberships Read (`memberships.read`), Workers › Edit (`workers-scripts.edit`; the form has
     no Scripts Write),
     Browser Run Write (`browser-rendering.write`). Cloudflare lists no `offline_access`, so Piopio doesn't ask for
     one; a refresh token that comes anyway is used, else Update asks to sign in again once the access token expired.
     To list them again (any API token of yours):
     ```bash
     read -s "CF_API_TOKEN?Paste your Cloudflare token: " && echo && curl -s "https://api.cloudflare.com/client/v4/oauth/scopes" -H "Authorization: Bearer $CF_API_TOKEN" | jq -r '.result[] | "\(.id)\t\(.name)"'
     ```
2. Copy the **Client ID** into `CLOUDFLARE_CLIENT_ID` in `packages/engine/src/cloudflare-oauth.ts` (it's public, like
   GitHub's). To try before building it in, start the dev app with `PIOPIO_CLOUDFLARE_CLIENT_ID=<id>` (and
   `PIOPIO_CLOUDFLARE_SCOPES="a b c"`, `PIOPIO_CLOUDFLARE_REDIRECT_PORT=<port>` if they differ).
3. **Try it while it's private** (new clients are; only members of your account can use one): Settings › Cloud ›
   Connect › Continue with Cloudflare, on a fresh account and on yours. Check that it deploys, that **Update** works
   later (with a refresh token it renews; without one it asks to sign in again), and that **Disconnect** removes it
   from Cloudflare's **Manage OAuth authorizations**.
4. **Make it public** (so anyone can use it), only once it works: it needs a logo, a client URL on a domain you verify
   with a TXT record (`cloudflare_oauth_client_publisher=…`, checked for up to two days), and the scopes. **Public is
   permanent**, and the domain can't change after it's verified.

Someone who signed in through Piopio can revoke it in Cloudflare (My Profile › Access Management › Authorizations);
Piopio then asks them to sign in again on its next Update.

## 15. The server image

`ghcr.io/antonioaragues/piopio-server`, linux/amd64 and linux/arm64, is what Rent one's first boot, installing over SSH
on Linux and the connect sheet's one command run. A Mac pulls the tag of its own engine version: a release build
`<version>-<build>`, a development build `latest`. (A Mac over SSH gets the Mac's own bundle instead, and Update always
sends the Mac's bundle, so neither needs the registry.)

**Publishing** is `.github/workflows/server-image.yml`, with the repository's own token (no personal token):
- **Each release** publishes itself: `scripts/release.sh --publish` makes the GitHub release, and the workflow builds
  that tag as `<version>-<build>`, `<version>` and `latest`.
- **By hand**: Actions › Server image › Run workflow, or
  ```bash
  gh workflow run server-image.yml
  ```
  publishes `latest` from main (what development builds pull); with `-f release=v0.2.0`, that release's tags again.

It builds arm64 under emulation, so a run takes a while (Chromium is most of the image), then pulls the result and
checks it answers `/v1/health`.

**Public.** The first publish (2026-12-14) came out public: the image's source label links the package to this public
repository, whose visibility it took. If it ever shows as private (a machine can't pull it signed out), change it on
github.com: your profile › **Packages** › **piopio-server** › **Package settings** › **Change visibility** › Public.
To check from any machine, signed out:
```bash
docker pull ghcr.io/antonioaragues/piopio-server:latest
```

## 16. The website

`apps/web` is piopio.app: static pages served by a Cloudflare Worker with no code of its own, so requests are free. It
isn't in the pnpm workspace and has no dependencies of its own; it borrows wrangler from `packages/cloud` and the Markdown
parser from `packages/engine`, so run `corepack pnpm install` first.

- `pages/`: one file per page. Its title and description are in the comment at the top; `build.mjs` adds the header and footer.
- **The docs aren't here.** `/docs` is built from `docs/guide/` by `guide.mjs`: one page per `.md` file, with the menu taken
  from `docs/guide/README.md`. Write there, never in `apps/web`.
- `static/`: styles, the home page's script, pictures, and `_headers` (the security headers).
- `site.json`: the legal name, contact email and date the privacy policy shows.
- The download button offers the newest version **with a date** in `CHANGELOG.md`, so deploy after each release. Deploy only then: the
  guide on `main` can describe what isn't out yet.

**Build and look at it** (`http://localhost:4820`):
```bash
corepack pnpm web
```
```bash
corepack pnpm --filter @piopio/cloud exec wrangler dev -c ../../apps/web/wrangler.jsonc --port 4820
```
The build stops on a link to a page, file or section that doesn't exist, and on an article missing from the guide's index.
CI runs it on every push.

**Before the first deploy:**
1. Fill in `site.json` (`privacyDate` as `2027-01-15`). `web:deploy` refuses to run without it.
2. Add piopio.app to your Cloudflare account (free plan) and point the domain to the nameservers it gives you, at the
   company you bought it from. Wait until Cloudflare says it's active.
3. Sign in: `corepack pnpm --filter @piopio/cloud exec wrangler login`.

**Deploy.** The first time also creates the domain's DNS record and certificate:
```bash
corepack pnpm web:deploy
```

Then verify the domain in Google Search Console and go on with Google's review ([7.4](#74-googles-review-pending)).
