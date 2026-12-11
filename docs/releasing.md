# Releasing Piopio

A release is a signed, notarized DMG, published as a GitHub release with the Sparkle appcast that installed copies
read. `scripts/release.sh` does all of it:

```bash
scripts/release.sh --publish 0.2.0
```

Installed copies check daily and download the update in the background (Settings › General turns either off). A
downloaded update shows the yolk **Update** chip in the sidebar: its preview has **Restart to Update** (Sparkle's
install-now, after anything running here finishes) and **See Every Change**; quitting installs it too. On the first
launch after an update, the window opens on **What's new in 0.x**, which stays in the sidebar until you're done with
it or for 3 days. **About Piopio** shows whether you're up to date and every version (docs/design/updates).

Write the version's section of [CHANGELOG.md](../CHANGELOG.md) in the shape its top comment describes: a headline, a
lead, one to three highlights with an SF Symbol (and optionally a picture in `docs/whats-new/<version>/` and a
`piopio:` link), then `### Improvements` and `### Fixes`. ChangelogTests checks the shape and that pictures exist. The
appcast gets the section as written (the app reads it for the chip's preview); the GitHub release gets a copy with the
pictures linked at the tag and without the symbol names and `piopio:` links.

Without `--publish` the script builds into `apps/mac/App/build/release-local/` and publishes nothing. Without any
setup you get an **ad hoc** signed DMG that runs on this Mac (handy for testing packaging), with no notarization and no
updates.

## What's in the app

| Path in `Piopio.app/Contents` | What |
|---|---|
| `MacOS/Piopio` | The app |
| `MacOS/piopio-engine` | Launcher: runs `Helpers/node` on `Resources/engine/main.js`, logs to `logs/engine.log` |
| `Helpers/node` | Node 24 LTS, arm64, pinned with its checksum in `scripts/fetch-node.sh` |
| `Resources/engine/` | The engine bundled by esbuild (`packages/engine/scripts/bundle.mjs`): `main.js`, the image worker, pi's docs (`pi/`) and two `.wasm` files |
| `Library/LaunchAgents/app.piopio.engine.plist` | Background mode (Settings › Engines › Keep running when Piopio quits) |
| `Frameworks/Sparkle.framework` | Updates (Sparkle 2.10.0, from `apps/mac/App/project.yml`, at the revision pinned in `apps/mac/App/Package.resolved`) |

Release builds get the engine from the **Bundle engine** build phase. Debug builds run the repo's engine with Homebrew's Node; set `PIOPIO_BUNDLE_ENGINE=YES` to bundle there too. To run another engine build in a Debug app:

```bash
defaults write app.piopio.Piopio customEnginePath /path/to/packages/engine/dist/main.js
```

Release builds ignore `customEnginePath`: any program running as you could set it, and the app answers its engine with Keychain secrets and Apple tools.

## One-time setup

### 1. Developer ID and notarization

You need a paid Apple Developer account.

1. In Xcode › Settings › Accounts, create a **Developer ID Application** certificate. Check it with `security find-identity -v -p codesigning`.
2. Create an app-specific password at appleid.apple.com, then store the notary credentials in the Keychain:
   ```bash
   xcrun notarytool store-credentials piopio-notary --apple-id <you@example.com> --team-id <TEAMID>
   ```
3. Create a **Developer ID provisioning profile** for `app.piopio.Piopio`: developer.apple.com › Certificates, IDs & Profiles › Profiles › + › Developer ID, pick the App ID and your Developer ID certificate, and download it. A development build signed with your team (see "Development builds" below) registers the App ID first. The profile lets the app use its own keychain access group, so secrets live in the data protection keychain and macOS never asks for a password. Without it, macOS refuses to launch a Developer ID build that claims the group.
   Make a second one the same way for `app.piopio.Piopio.secrets`. That's `Contents/Helpers/piopio-secrets.app`, which reads secrets for the background engine while the app is closed (docs/spec/02-architecture §7). A team-signed development build registers that App ID too. Without this profile the release still works, but the helper gets no access group, and a background engine waits for the app to read its keys (the script warns).
4. Release with all three:
   ```bash
   PIOPIO_SIGN_IDENTITY="Developer ID Application: <Name> (<TEAMID>)" PIOPIO_PROVISIONING_PROFILE=~/Downloads/Piopio_Developer_ID.provisionprofile PIOPIO_SECRETS_PROVISIONING_PROFILE=~/Downloads/Piopio_Secrets_Developer_ID.provisionprofile PIOPIO_NOTARY_PROFILE=piopio-notary scripts/release.sh 0.1.0
   ```

The script checks that each profile belongs to the same team and to its bundle's App ID, and embeds it as that bundle's `Contents/embedded.provisionprofile`. It adds `com.apple.application-identifier`, `com.apple.developer.team-identifier` and `keychain-access-groups` (the app's `<TEAMID>.app.piopio.Piopio`, for both) to their entitlements. Then it signs from the inside out with the hardened runtime and a secure timestamp. Order: Node (with `apps/mac/App/Node.entitlements`, JIT for V8 and WebAssembly), the launcher, `piopio-fm`, `piopio-secrets.app`, Sparkle's helpers, then the app. It then builds the DMG, signs it, notarizes it, staples it, and checks it with `spctl`.

### 2. Sparkle signing key

Updates are signed with an EdDSA key. Create it once; it goes into your login Keychain:

```bash
apps/mac/App/build/SourcePackages/artifacts/sparkle/Sparkle/bin/generate_keys
```

Its public key is the default `PIOPIO_SPARKLE_PUBLIC_KEY` in `scripts/release.sh` (`generate_keys -p` prints it). Back
up the private key (`generate_keys -x <file>`) in a password manager: **if it's lost, existing installs can't be
updated.** The first release that signs with it asks once for access to it in the keychain: choose Always Allow.

### 3. Feed URL

The feed is the newest GitHub release's `appcast.xml`: `https://github.com/antonioaragues/piopio/releases/latest/download/appcast.xml`,
the default `PIOPIO_FEED_URL` in `scripts/release.sh`. Each release uploads the whole appcast again, with the history
kept in `apps/mac/App/build/release/updates/` (fetched from the live feed if that folder is gone), and each DMG under
its own tag (`PIOPIO_DOWNLOAD_URL_PREFIX` defaults to `…/releases/download/v<version>/`).

Only Developer ID builds get the feed and key by default, and only `--publish` writes to `release/updates/`, so a test
build never points at the real feed or ends up in it; `--publish` also refuses an appcast that lists downloads outside
GitHub. Debug builds and ad hoc builds don't update: "Check for Updates…" is disabled, and Settings › General says the
build doesn't update itself.

### This Mac's settings

`scripts/release.env` (not committed) holds the signing identity, both provisioning profiles and the notary profile,
so a release needs no variables. The environment wins over it: `PIOPIO_SIGN_IDENTITY=- scripts/release.sh 0.1.0` is
an ad hoc build.

### 4. Google sign-in secret

Piopio's Google agent client ID is in the code (`GOOGLE_AGENT` in `connectors/hub.ts`), but its secret is kept out of git. The release bundle reads it from `PIOPIO_GOOGLE_AGENT_CLIENT_SECRET`, or else from the login keychain. Store it there once:

```bash
security add-generic-password -s "Piopio release" -a google-agent-client-secret -w
```

It prompts for the secret: Google Cloud › Google Auth Platform › Clients › "Piopio agent" (setup.md §7.7). Without it, the build prints a warning, and connecting Google Calendar, Gmail or Google Drive needs Settings › Connectors › Developer setup.

### Development builds

Ad hoc builds keep secrets in the login keychain. macOS identifies an ad hoc build by its hash, so after every rebuild it asks for your password once per secret ("Always Allow" only lasts until the next build). Signing with your team fixes that:

```bash
scripts/setup-signing.sh <TEAMID>     # writes apps/mac/App/Signing.local.xcconfig (not committed)
scripts/build-app.sh
```

It needs your account in Xcode › Settings › Accounts. Xcode then makes the Apple Development certificate and a development profile with the keychain access group (`-allowProvisioningUpdates`). The app then uses the data protection keychain (`Keychain.usesDataProtection`): no prompts, items only on this Mac (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`, no iCloud sync, not in backups). Each secret still in the login keychain moves over the first time it's read, with one last prompt. `scripts/setup-signing.sh --remove` goes back to ad hoc.

A team-signed build also signs `piopio-secrets.app` (its own App ID, `app.piopio.Piopio.secrets`, and profile) with the same group, so the background engine reads secrets while the app is closed.

`piopio-cli` can't carry a provisioning profile, so it keeps using the login keychain. Secrets moved to the data protection keychain aren't visible to it; give it its own with `piopio-cli key set openrouter`.

## Each release

1. **Write what's new** in [CHANGELOG.md](../CHANGELOG.md): a `## 0.2.0 · 2026-12-20` section on top, for people who
   use Piopio, not a commit list. `git log v0.1.0..HEAD --format=%s` is the raw material; an agent can draft it.
   `swift test` checks the file's headings (`ChangelogTests`).
2. **Bump** `MARKETING_VERSION` in `apps/mac/App/project.yml` to the same version, so Debug builds say it too.
3. **Commit and push** to `main`.
4. **Release:**
   ```bash
   scripts/release.sh --publish 0.2.0
   ```
   Before building, it checks: a Developer ID and notarization, the Google secret, `gh` signed in, no `v0.2.0` yet,
   no uncommitted changes in `apps`, `packages`, `scripts` or `CHANGELOG.md`, `HEAD` pushed to `origin/main`, and the
   version's section in CHANGELOG.md. Then it builds, signs, notarizes, makes the appcast (the section becomes the
   update's notes) and creates the GitHub release `v0.2.0` at `HEAD` with the DMG, the new deltas and `appcast.xml`.

- `CFBundleVersion` is the commit count (`PIOPIO_BUILD` overrides it). Sparkle compares it, so it has to grow.
- `apps/mac/App/build/release/updates/` keeps every published DMG, so `generate_appcast` can make delta updates. On
  another Mac the deltas are skipped; the history comes from the live feed.
- The background engine (if on) is restarted by the app after an update: on launch, the app compares the engine's version with its own.
- To test an update on this Mac without publishing: two ad hoc builds with
  `PIOPIO_FEED_URL=http://127.0.0.1:8765/appcast.xml`, a throwaway key (`PIOPIO_SPARKLE_PUBLIC_KEY`,
  `PIOPIO_SPARKLE_KEY_FILE`) and `PIOPIO_DOWNLOAD_URL_PREFIX=http://127.0.0.1:8765/`, then serve
  `build/release-local/updates/` on that port. `PIOPIO_DEMO_CHECK_UPDATES=install` on the older app downloads it and
  shows the Update chip; Restart to Update installs it. `defaults write app.piopio.Piopio lastRunVersion 0.0.1` shows
  What's New at the next launch.
- Without a feed (Debug builds), `PIOPIO_DEMO_UPDATE=ready|available|waiting|checking|failed` with
  `PIOPIO_DEMO_UPDATE_NOTES=<a section's file>` fakes an update for the chip, its preview (`PIOPIO_DEMO_UPDATE_PREVIEW=1`),
  the page and About (`PIOPIO_DEMO_ABOUT=1`); `PIOPIO_DEMO_WHATS_NEW=<version>` opens What's New with its sidebar row.

## Checking a build

```bash
scripts/app-smoke.sh /tmp/smoke.png Release   # runs the Release app on its bundled engine with the scripted model
```

Verified locally (2026-10-20, ad hoc signing):
- The DMG app runs its own engine on hardened-runtime Node.
- Sparkle found, downloaded (delta), verified and installed an update from a localhost feed.
- Background mode survived app quit, reattached on relaunch, restarted the engine after an in-place update, and unregistered cleanly.

Not yet verified: Developer ID signing, notarization and Gatekeeper, because they need the Apple account.
