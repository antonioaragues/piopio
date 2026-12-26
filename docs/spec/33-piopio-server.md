# 33 · Piopio Server: your cloud on a machine you choose

Status: draft 2026-11-21; **decided by the user the same day (§11, PS1–PS8, every recommendation accepted)**; **PS0
built 2026-12-13 (§13)**, checked end to end with two real engines, not yet in a container (no Docker on the build Mac);
**PS1's Rent one built the same day against a fake Hetzner API (§14)**, never run on a real account.
It adds a second kind of cloud to 30 (the cloud target): besides your Cloudflare Worker, **a Piopio Server**, the
engine running headless on a machine you rent or already have. The user's requirement for it, in their words: its
deployment must be **very** simple. §4 weighs the options against that.

## 1. Why

- **One container covers every cloud.** AWS, Google Cloud and Azure have nothing like a Durable Object (an actor
  with its own SQLite, an alarm, hibernating sockets and a URL in one thing). A native port to each would mean four
  or five services, IAM, a deploy flow of its own and a test matrix, all to rebuild what the Worker already does.
  The people who need "it runs in our AWS" can run a container on a VM there (§7).
- **The engine is already portable.** The Mac's engine is a Node process. It runs `AgentCore` on `node:sqlite`
  (`runtimes/agent.ts`), reads Telegram by polling (`channels/manager.ts`), and hosts chats and Build sessions. A
  server is that engine with a network front door, its own secret store and a Dockerfile. It isn't a rewrite.
- **It does what the Worker can't** (§3): subscription models, local MCP servers, coding agents, a real browser,
  and Build on a disk that stays. That makes 30's K7 (Build in the cloud) much cheaper on a server than on
  Cloudflare's containers.
- **Your data on your machine.** A rented box in the region you pick, a home server or a Mac mini. That fits X1 (no
  Piopio-hosted backend) and "local by default".
- **Orca does the same** (research/orca.md): a "Remote Orca Server" that keeps going while the laptop sleeps.

## 2. What it is

- **`piopio-server`:** the engine (`Engine` from `packages/engine`) without the app. It listens on HTTP and
  WebSocket instead of the Mac's Unix socket, and it serves **the Worker's routes** (`/v1/health`, `/v1/agents`,
  `/v1/ws?agent=…`, `/v1/channels/…`, `/v1/oauth/callback`). The Mac's `CloudLink` connects to it as it connects
  to a Worker: K1's "Advanced" connection already takes an address and an owner token.
- **One image** for `linux/amd64` and `linux/arm64`, with everything it keeps in one volume (`/data`, the
  engine's `PIOPIO_HOME`). Every way of deploying it (§4) runs this image, and the same engine runs natively on a
  Mac.
- **In the app it's a place like the Worker:** the location chip still says `Cloud`. Settings › This Mac & cloud
  says which cloud it is (`Cloudflare · piopio-cloud` or `Server · hel1 · 4 GB`), and the toolbar subtitle reads the
  same as 30 §7 ("keeps going with your Mac off").

## 3. What it can do, next to the Worker

| Capability | Cloudflare Worker (30 §4) | Piopio Server |
|---|---|---|
| **Models** | API-key providers only | API-key providers; **subscription sign-ins** once §11 PS7 is settled |
| **Memory, automations, messages** | Yes, woken by the object's alarm | Yes, the engine's own timers (the process is always up) |
| **Web search and fetch** | Yes | Yes |
| **Connectors** | Remote MCP servers, OAuth back to the Worker | Remote ones the same way, **plus local (stdio) MCP servers** running on the server |
| **A browser** | Browser Run, paid by the hour | **Chromium with Playwright in the image**, profiles on the disk, Live View through the app (to design) |
| **Code, files, Build** | A container per session, fresh disk after sleep | **The server's disk:** clones and worktrees stay, toolchains stay installed, nothing is lost when idle |
| **Coding agents** (31) | No | Claude Code, Codex and Antigravity CLI, if their plans allow it on a server (PS7) |
| **Mac apps** | Through the Mac Bridge | The same Mac Bridge (30 §5): the Mac dials out to the server |
| **Channels** | Telegram, WhatsApp, Slack by webhook | Telegram **by polling** (no inbound port needed); WhatsApp and Slack by webhook, which needs public HTTPS (§5) |
| **Phone app** (30 §6) | The gateway on the Worker | The same gateway routes on the server |
| **What you look after** | Nothing | Disk, updates (one click, §6.3), backups (§6.4) |

**The Worker is still the "I don't want to run anything" choice.** The server is for people who want more of what
the Mac can do while the Mac is off, or want it on their own machine.

## 4. Deploying it: the options, weighed

**What "very simple" means here:**
- No terminal for the default path, no config file, no domain to buy, no DNS.
- At most one thing pasted (a token), as with Cloudflare today.
- About three minutes from "Set up" to a connected server.
- Updating is one button in the app, and removing it is one button that also stops the bill.

| | Option | What you do | What you need | Simple? | Verdict |
|---|---|---|---|---|---|
| **A** | **Rent one from the app** | Settings › This Mac & cloud › Cloud › Server › **Rent one…**: pick a provider, paste its API token (an Open button goes to the token page), keep the suggested region and size, wait. The app creates the machine, which installs itself on first boot (cloud-init), gets a certificate (§5) and pairs. | An account with a VPS provider; a few euros a month (to check) | **Most:** the same shape as the Cloudflare connect the user already knows | **Optional, and last** (revised 2026-12-13, §11 PS5): each provider is its own API to keep working. Hetzner Cloud built (PS1); no more providers unless asked for |
| **B** | **Use a machine you have, over SSH** | **Add a machine…**: its address and user. The app uses your SSH keys (`~/.ssh`, the agent), checks the system, asks before installing Docker if it's missing, starts the image as a service and pairs. On a Mac it installs the engine natively with a launch agent. | A Linux box or a Mac you reach by SSH with a key; root or passwordless sudo | High for people who have a server; needs SSH | **Second.** Covers VPSs anywhere, VMs on AWS, Google and Azure, a home server, a Mac mini |
| **C** | **One command** | Type the server's address; copy the command the app makes for it (`cloud.serverCommand`: `docker run …` with this Piopio's image and version, the volume, the port and that address, nothing to edit), run it anywhere. The server prints a **pairing code and a QR code**; Connect a server › paste the address and the code. | Docker | Medium: one terminal step | **The base.** A and B use exactly this; it's also the path for NAS boxes (Synology, Unraid), PaaS and anything else |
| D | One-click PaaS templates (Railway, Render, Fly, DigitalOcean App Platform) | A Deploy button in the README | An account on that platform | High, but each platform differs: volumes, always-on pricing, some sleep when idle (which breaks "always on"), no shell for Build's toolchains | **Later**, and only if asked for. Each template is one more thing to keep working |
| E | Another Mac as the server | On a second Mac with Piopio: Settings › **Serve my other Macs** | A Mac that stays on | Very, for Mac owners | **Later**, as a setting over B's native install; reaching it from outside the home network needs §5's choices anyway |
| F | Marketplace images (AWS AMI, Google Cloud image, Azure template) | Launch from the marketplace | A big-cloud account, IAM | Low | **No.** B and C on a VM cover those clouds (§7) |

**Decided (PS3): build C first, then A, then B.** C is the image, the pairing code and Connect a server, which the
other two use as they are. A is what the app offers by default, because it's the only path with no terminal, no
server and no domain. B follows for people who already run a machine.

### 4.1 What Rent one does, step by step

1. **Token:** the provider's API token (read and write on servers), kept in the Keychain to update and remove the
   server later, like `CLOUD_CLOUDFLARE_TOKEN` today.
2. **Machine:** one recommended size (2 vCPU, 4 GB, 40 GB disk; enough for agents, chats and a Build session) and
   the region nearest to you. "Change" shows the others with their monthly price, read from the provider's API.
3. **First boot:** cloud-init installs Docker and runs C's command with a **one-time pairing secret**. The secret
   works once, expires after 15 minutes, and is replaced by the real owner token, which the server makes and the app
   keeps in the Keychain. Nothing else is in the machine's user data.
4. **Firewall:** the provider's firewall opens 443 and 80 (for the certificate) only, and SSH only if you ask.
5. **Connect:** the app waits for `/v1/health`, pairs and shows the card: where it is, what it costs a month, what
   runs there, and **Update**, **Back up** and **Remove**.
6. **Remove:** brings the agents and conversations back to the Mac first (like 30 §9's Disconnect), then deletes
   the machine, so the bill stops. The confirmation names the machine and says it can't be undone.
   *(30 §13 as built: Disconnect doesn't bring anything back; it and Remove are refused while an agent
   or a conversation is there. If the server doesn't answer, Remove still refuses and Disconnect warns, then goes. 30 §9's
   "Bring everything back to this Mac" is the target, not built.)*

### 4.2 What the other paths share

- **Pairing:** a short code (and QR code) printed by the server on first start and shown again with
  `piopio-server pair`; it works once and expires. The phone pairs from the Mac as in 30 §6, never by this code.
- **The same card** in Settings for every path. The only difference is that Remove deletes the machine only for A;
  for B and C it stops and uninstalls the service, or says what to delete by hand.

## 5. Reaching it

Only the Mac and the phone need to reach the server. Telegram is read by polling, so most agents need no inbound
traffic. WhatsApp's and Slack's webhooks, and OAuth callbacks for connectors, need a public HTTPS address.

| Option | How | Good | Not so good |
|---|---|---|---|
| **Public HTTPS on the IP address** | The server gets a certificate for its IP address (Let's Encrypt's short-lived IP certificates, renewed by the server; to check) | No domain, no DNS, nothing else installed; webhooks and OAuth work | One open port; the owner token is all that stands at the door |
| Public HTTPS on your domain | You point a name at the server and type it in Setup | A name you recognize; certificates as usual | A DNS step |
| **Private only (Tailscale)** | Paste a Tailscale auth key; the server joins your tailnet, and nothing is open to the internet | Nothing exposed | Tailscale on the Mac and phone; WhatsApp, Slack and OAuth callbacks need a public address (Tailscale Funnel, to check) |
| Cloudflare Tunnel | A tunnel token from your Cloudflare account | No open port, a name on your zone | A Cloudflare account and a domain on it |

**Decided (PS4):** public HTTPS on the IP address by default (A sets it up by itself), your domain as an option,
and **Private only** as one switch for people who want nothing open. Cloudflare Tunnel waits.

## 6. Running it

### 6.1 Secrets
- On the Mac the engine asks the app's Keychain (`SecretBroker`'s reverse requests). The server has no app around
  it, so it keeps **its own store**: one file in `/data`, encrypted with a key the server makes on first start.
- **Model keys** go up from the Mac at setup and on Update, as K1 does for the Worker's OpenRouter key, so the
  server's key never drifts from the Mac's.
- **Connectors** sign in separately for the server, with the OAuth callback on the server (30 CT2: nothing copied
  off the Mac's Keychain).

### 6.2 Who may use it
- The owner token (the Mac), a revocable device token per phone (30 §6), channel webhooks by their own secrets,
  OAuth callbacks by state. Everything else is closed.
- Repeated bad tokens slow down and then lock the source out for a while.
- The engine runs as a non-root user in the container. Build's shell runs inside the container too, so the worst a
  session can do is limited to the server, not your Mac. On B's native Mac install the shell runs as that Mac's user,
  and Setup says so.

### 6.3 Updates
*Built differently (§18): the Mac sends its own server bundle, so nothing is downloaded or published.*
- **The server's version follows the app's** (the Engine Protocol version must match). After the app updates, the
  card shows **Update**: the server downloads the engine for that version from the GitHub release, checks its
  signature, and restarts its own process.
- The image is a thin runtime plus a small supervisor, so this works the same on every path, with no Docker socket
  and nothing to run by hand. A new image (a new Node, a new Chromium) is rare, and the card says when one is needed.

### 6.4 Backups
*Built (§18): the Mac's own backup is the app's (Swift), so a server's is the engine's, encrypted on the Mac.*
- **Back up** saves `/data` as one file on the Mac. The engine already backs up and restores on the Mac, so this
  reuses it.
- On A, the provider's own backups can be turned on in Setup, with their price shown.
- Leaving always offers to bring everything back to this Mac first.

## 7. AWS, Google Cloud and Azure

They're covered by **a VM with C's command, or B over SSH**, with the data on the VM's own disk. SQLite wants a
local block disk, not a network file system, and that choice rules out each cloud's serverless containers:

| Cloud | Use | Don't use, and why |
|---|---|---|
| **AWS** | EC2 (`t4g.small` or larger) or Lightsail, EBS disk | ECS/Fargate with EFS: SQLite on NFS |
| **Google Cloud** | Compute Engine (`e2-small` or larger), persistent disk | Cloud Run: it scales to zero and its volumes are Cloud Storage or NFS |
| **Azure** | A VM (`B2s` or larger), managed disk | Container Apps with Azure Files: SQLite on SMB |

**Not planned:** native backends on Lambda and DynamoDB, Cloud Run and Firestore, or Durable Functions and Cosmos
DB. Revisit only if someone needs serverless on one of those clouds and the Worker's design maps onto it cleanly.
A "Rent one" provider on a big cloud (Lightsail, say) waits too: their API credentials are heavier than a
provider's single token.

## 8. Under the hood

- **One agent host, two adapters.** The AgentDO's method handling (`packages/cloud/src/agent-do.ts`: deploy,
  export, retire, sessions, runs, pause, decide, undo, status, inbox) moves into `@piopio/runtime` as a portable
  agent host. It gets a Durable Object adapter (alarm, `ctx.storage.sql`, hibernating sockets) and a Node adapter
  (timers, `node:sqlite`, `ws`). The Mac's `runtimes/agent.ts` already does most of what the Node adapter needs.
- **The front door:** a small HTTP and WebSocket server in `packages/engine` (or a `packages/server` around it)
  serving the Worker's routes with the same auth (`packages/cloud/src/auth.ts`'s rules).
- **Chats and Build sessions** (30's K2 and K7) are, on a server, the engine's own sessions, reached over the full
  Engine Protocol with `location: "cloud"` refs through CloudLink. That's where the server gets ahead of the Worker:
  no `ConversationDO` or container orchestration to build for it.
- **Tools say where they run** (30 §8): `engine.hello` from a server reports what it serves (`browser`, `shell`,
  `localMcp`, `subscriptions`…), so `AgentCore` offers the same tool list on the Mac, on the Worker and on a server,
  each with what it can reach.
- **The image:** Node with `node:sqlite`, git, Python, Chromium with Playwright, the engine and its supervisor.
  Language toolchains beyond those are installed by a session when a project needs them, and stay on the disk.
- **One cloud at a time** (PS6): the app connects either a Worker or a server.

## 9. What you see

- **Settings › This Mac & cloud › Cloud** offers two cards before anything is connected: **Cloudflare** ("Nothing to
  run. Agents and chats; free to try, $5 a month for daily use") and **Your own server** ("Also Build, a browser and
  local tools. A few euros a month, or a machine you have"). Each card says in one line what it can't do.
- **Your own server** opens on Rent one (A), with "Use a machine I have" (B) and "Run it myself" (C) beneath it.
- After connecting, the card from §4.1. The rest of the app (badges, the location chip, Keep it always on) is 30's,
  unchanged.

## 10. Phases

| Phase | What | Shows it works |
|---|---|---|
| **PS0** · the image and one command | `piopio-server`, the Worker's routes for agents (K1 parity), the agent host with its Node adapter, the secret store, pairing code, Connect a server, Update | An agent moved up to a server started with C keeps running its automations with the Mac off and answers on Telegram by polling |
| **PS1** · Rent one | Hetzner Cloud, then DigitalOcean; cloud-init, the IP certificate, the firewall, Remove, backups | From a fresh account: paste a token, and an agent runs on its own server about three minutes later |
| **PS2** · Over SSH | Linux with Docker, then macOS natively with a launch agent | A Mac mini at home becomes the cloud for a MacBook |
| **PS3** · More than agents | Chats and Build sessions on the server (K2 and K7 there), Chromium, local MCP, Private only (Tailscale) | A Build session continues on the server, keeps its worktree overnight and opens a PR |
| **Later** | Coding agents and subscriptions on the server (PS7), PaaS templates (D), Serve my other Macs (E), Cloudflare Tunnel, several clouds at once | |

**Where it fits:** PS0 needs only K1 (on the account) and the agent host extraction. PS0–PS1 go right after K1 on
the account, before K2 (PS8).

## 11. Decisions (2026-11-21)

The user accepted every recommendation as written.

| ID | Question | Decision |
|---|---|---|
| PS1 | Offer a Piopio Server next to the Cloudflare Worker? | **Yes**, as a second kind of cloud with the same routes |
| PS2 | Native backends on AWS, Google Cloud or Azure? | **No**: a VM with the image covers them (§7) |
| PS3 | Which deploy paths, in what order? | **C, then A, then B** (§4); D and E later; F never |
| PS4 | Default way to reach it? | **Public HTTPS on the IP address**; your domain as an option; Private only as a switch (§5) |
| PS5 | First provider for Rent one? | **Hetzner Cloud**, then DigitalOcean. **Revised 2026-12-13:** Rent one, with its specific vendors, is optional and left for the end. The generic ways (a machine you have, over SSH, and the one command) are the default; the app lists Rent one last. What's built for Hetzner stays; DigitalOcean and checking Hetzner on a real account wait |
| PS6 | One cloud at a time, or a Worker and a server together? | **One at a time** for now |
| PS7 | Subscription sign-ins and coding agents on the server? | **After checking each plan's terms** for use on your own server; API keys until then |
| PS8 | Order next to 30's K2–K7? | PS0–PS1 **right after K1 on the account**, since PS3 then makes K7 cheaper than Cloudflare's containers |

## 12. Not verified

- Let's Encrypt's certificates for IP addresses: availability, lifetime, and whether Caddy or the engine renews them.
- Hetzner Cloud's and DigitalOcean's current prices, sizes and API (servers with user data, firewalls, backups).
- The image's size with Chromium and Playwright, on both architectures.
- Whether Claude, Codex and Antigravity plans allow their CLIs on a server you own for your own use (PS7).
- Tailscale Funnel for webhooks and OAuth callbacks in Private only mode.
- How much of `agent-do.ts` depends on the Agents SDK (`agents/harness/pi`, `agents/lifecycle`,
  `agents/websockets`) and how cleanly it splits into host and adapter.
- Live View for the server's Chromium (a stream to the app's pane and the phone), which Browser Run gives the
  Worker for free.

## 13. PS0 as built (2026-12-13)

A Mac pairs with a server by its address and a code, moves an agent up, talks to it and brings it back.
`packages/engine/test/server.test.ts` runs both engines for real (the faux model), the server behind its TLS front
door with its own certificate.

**Decided while building: the server is the engine, not a port of the Worker's object.** 33 §8 planned one agent host
with a Durable Object adapter and a Node adapter. The engine already runs agents on Node with everything the Worker
lacks (connectors, the browser, local MCP), so a server answers the Worker's agent methods with the engine's own
agents, and what both clouds share went to `@piopio/runtime` instead: the agent core, the conversation view, the
memory methods, the input builder and self-changes (30 §13's gaps, closed the day before). §8's adapter split is not
needed.

**What runs**
- **`piopio-server`** (`packages/engine/src/host/main.ts`, `server.js` in the bundle): the engine with `host` set.
  Its data folder is `PIOPIO_HOME` (`/data` in the image). The first start prints a pairing code and the
  certificate's fingerprint; `piopio-server pair` makes a new code (pairing again replaces the Mac's token).
- **The front door** (`host/front-door.ts`): the Worker's routes on HTTPS (`ws` for the sockets). `/v1/health` and
  `POST /v1/pair` are open; `/v1/agents` and `/v1/ws` need the owner's token at the upgrade, and `engine.hello` checks
  it again. Ten bad tokens or codes from one address in ten minutes lock it out for fifteen. A socket's connection is
  the engine's own protocol connection, but nothing it offers is taken up: a Mac never answers for secrets, app tools
  or consent on its server.
- **Pairing** (`host/server-state.ts`): an eight-character code, once, for fifteen minutes, traded for a new owner
  token kept in `server.json` (mode 600).
- **TLS** (`host/tls.ts`): its own certificate, made with openssl at first start (EC P-256, ten years, the
  `PIOPIO_PUBLIC_HOST` in it). The Mac pins it at pairing (`host/pinned.ts`: the certificate is the only one trusted,
  its fingerprint checked in place of the host name), and Settings shows its fingerprint to compare with the one the
  server printed. Your own certificate (`PIOPIO_TLS_CERT`, `PIOPIO_TLS_KEY`) is used as any https site, with no pin.
  `PIOPIO_SERVER_HTTP=1` is plain HTTP for a proxy that does TLS.
- **Secrets** (`host/secret-store.ts`): one AES-256-GCM file with its key beside it, both mode 600, registered as the
  engine's only secret source. The Mac gives it its OpenRouter key at pairing and on Update (`server.secrets`, which
  takes model providers' keys only).
- **Hosting** (`sessions/hosted.ts`): `agents.deploy`, `export`, `retire`, `definition` and `status`, as the Worker
  answers them. `moveUp` and `moveDown` on the Mac were split into `packAgent` and `unpackAgent`, and a server uses
  the same two from the other side: an agent arriving there is unpacked as one coming back to the Mac is (its
  schedules and reminders become automations, its memory and bot are kept), and one leaving is packed as one going up
  is. Its definition revision and its own changes work as on the Worker. A memory view's `cloud` provider is the
  server's built-in one.
- **On the Mac:** Settings › Cloud › Connect… has Cloudflare and Your own server; the server side shows the one
  command, then takes the address and the code (`cloud.pair`). The card says "Your own server", shows the pinned
  certificate, and Update gives the server the current model key.
- **The image** (`packages/engine/server/Dockerfile`, `scripts/server-image.sh`): Node 22 on Debian slim, with git,
  Python, openssl and tini, running as a non-root user, from the engine's bundle (JavaScript and WASM, so one bundle
  serves amd64 and arm64). **Not built yet:** this Mac has no Docker. `node <bundle>/server.js` was run and answered.

**Not in PS0 yet**
- Update (33 §6.3) and Back up from the Mac (§6.4): built 2026-12-13 (§18). Remove (only for Rent one, PS1).
- Telegram by polling works as on the Mac (the engine's own), but no test runs a bot on a server yet.
- Agents only: chats and Build on the server are PS3, and `engine.hello` says so (`runtimes: ["agent"]`).
- Let's Encrypt for the IP address (§5, PS1's Rent one sets it up).

## 14. PS1 as built (2026-12-13): Rent one on Hetzner

**What you do:** Settings › Cloud › Connect… › Your own server › Rent one: Open Hetzner (a project's Security › API
tokens, Read & Write), paste the token, See Sizes. The sizes come from Hetzner's API with their monthly price, cheapest
first, and the recommended one (2 vCPU, 4 GB, 40 GB) and its first place are chosen. Rent. The card then says
"Hetzner · hel1 · cx22 · €4.59 a month", and **Remove…** (a confirmation naming the machine, "can't be undone")
deletes it at Hetzner and forgets it, refused while agents run there.

**What Piopio does** (`host/rent.ts`, `CloudLink.rent`): a firewall `piopio-server` that lets in TCP 443 only (made
once, labelled `made-by=piopio`), a Debian 12 machine with it and a first-boot script (cloud-init) that installs
Docker and runs `ghcr.io/antonioaragues/piopio-server:<version>` (`latest` for a dev build; `PIOPIO_SERVER_IMAGE`
overrides it) with `PIOPIO_PUBLIC_HOST` from Hetzner's metadata and a pairing code the Mac made
(`PIOPIO_PAIRING_CODE`). The server takes that code once, only while nobody owns it, for fifteen minutes. The Mac
waits for it to answer (eight minutes at most), pairs with the code, pins its certificate and gives it its model key,
as with a server you started. **A machine that doesn't pair is deleted again**, and the app says its bill stopped only
when Hetzner confirmed the delete; one it couldn't delete is named, still billed, for Hetzner's console. The Hetzner
token is kept in the Keychain (`CLOUD_HETZNER_TOKEN`) for Remove, before the machine is made, so a Keychain that refuses
it stops before anything is billed. A server that paired but didn't get the model key (none on the Mac, or the call
failed) says so with its status (`error`, while reachable) until Update gives it. The machine's id is kept as soon as
it's made (30 §3.3's operation), so one left by a cancel, a refused delete or Piopio quitting halfway is still known,
and Settings › Cloud offers to remove it. Over SSH, a failed install is removed again the same way, said only when the
remove script succeeded.

**Hetzner keeps a machine's user data**, so the script holds only the one-time code; the owner token and model key
never go in it (the test checks the script for a key).

**Not verified:** a real Hetzner account (the user's block): the API's shapes were checked against Hetzner's docs
and tools on 2026-12-13, not by a call. The image is published by the **Server image** workflow (2026-12-14,
setup.md §15): each release, and `latest` from main by hand. DigitalOcean, backups (§6.4) and Let's Encrypt
for the IP address wait.

## 15. PS2 as built (2026-12-13): a machine you have, over SSH

**What you do:** Settings › Cloud › Connect… › Your own server › **A machine I have**: `user@host` (or an alias from
your SSH config) and the port Piopio answers on there (8443, since a machine you already run often uses 443).
**Check** signs in and says what it found and what installing will do; on Linux without Docker a checkbox asks
before installing it. **Install** pairs as Rent one does. The card then says "me@mini.local · macOS", **Update**
installs this Piopio's server again (same data, same pairing, then the model key), and **Remove…** stops it and
deletes it with its data; the machine itself stays.

**How** (`host/ssh.ts`, `CloudLink.sshCheck`, `sshInstall`):
- **SSH is the system's** `/usr/bin/ssh` with `BatchMode=yes` (your keys, config and agent; never a password) and
  `StrictHostKeyChecking=accept-new` (a new host is remembered as `ssh` does after "yes"; a changed key is refused).
  `ssh -G` resolves an alias to the host the server's address and certificate use. Every value put into a script
  (address, image, port, code) is checked against a strict pattern first.
- **Linux:** the same `docker run` as Rent one's first boot (`dockerRuns`, one place for both; since 2026-12-26 two containers, 56 §17), with Docker installed
  first only when you ticked it (`apt-get install docker.io`, else Docker's `get.docker.com`). Root, passwordless
  sudo, or a user in the `docker` group.
- **macOS:** natively, not in Docker: the server bundle (without the app's engine, its command line or the Worker)
  and the app's own Node (arm64; an Intel Mac uses its own Node 22+) go over the SSH connection as a tar stream to
  `~/Library/Application Support/Piopio Server/app`, the data to `~/.piopio-server` (short enough for the engine's
  socket path, which macOS caps at 103 bytes), and a launch agent `app.piopio.server` keeps it running, in the
  user's GUI session when there is one, else the user's own launchd domain. It runs as that user (33 §6.2), which
  Check says.
- **One that doesn't answer** in three minutes is uninstalled again, with the port named as the likely cause.

**Shows it works:** `packages/engine/test/server.test.ts` runs the real install scripts on this Mac against stubs for
`docker`, `launchctl`, `sudo` and `uname`, and pairs with the test's real server (Linux with Docker installed on
request, Update and Remove; a Mac's files, launch agent, Update keeping data, Remove), plus `SystemSsh` against a
fake `ssh` for quoting. The Mac script was also run with the real bundle, and the server started from its launch
agent's plist answered and paired with the Mac's code.

**Not verified:** a real second Mac or Linux box over SSH (the user's block). The launch agent's user domain without
a GUI login, and whether macOS's application firewall asks about Node's incoming connections there. Linux needs the
image published (as Rent one).

## 16. PS3 as built (2026-12-13): chats and Build sessions on your server

**What you do:** with a server paired, a chat's or Build session's menu in the sidebar has **Move to Your Server**
*(2026-12-22: **Continue on Your Server…**, with a sheet first and secrets kept off GitHub: 55 §4.4)*;
once there it has a `cloud` glyph and **Bring Back to This Mac**. Settings › Cloud's card has **GitHub on your
server**: Sign In… by device code, as on the Mac (nothing is copied off this Mac's Keychain, 30 CT2). Build sessions
there fetch, push and open pull requests with it.

**How** (`sessions/remote.ts`, `sessions/remote-build.ts`):
- **A chat** moves as a pack (`SessionPack`): its catalog entry without this machine's paths, its pi session files
  (the header's folder rewritten for the other side), its folder and its attachments. The server takes it in
  (`sessions.adopt`); the Mac's copies go to the Trash and its entry stays, with `remote` set, mirrored from the
  server's `catalog.changed` notifications and its list after each reconnection (`watchServer`). Coming back is the
  same in reverse (`sessions.pack`, then `sessions.retire` there).
- **While it's there** the Mac's engine relays: opening and subscribing go through a `CloudAgentView` (as a cloud
  agent's), sending keeps the Mac's copy of attachments, and **every other call with its `ref` goes to the server as
  it is** (`Sessions.forwardsTo`, at the engine's dispatch): edits, branches, the model, approvals, renames, changes,
  diffs, pull requests. Calls by folder (`git.*` and the like) go there when the folder is a moved Build session's.
- **What it waits on you for** (`sessions/away-decisions.ts`, 2026-12-22): the server keeps the decision; the Mac lists
  it with its own (read on the server's `decisions.changed` and after each reconnection) and relays `decisions.get`,
  `answer` and `revise` for it. Before, only `sessions.*` calls were relayed and the card said it was answered already.
- **A Build session's work goes by git** (30 §3.2): the Mac makes one commit of what the session has (its commits and
  what's uncommitted, untracked files included) in a separate index, so your folder, index and branch don't change,
  and pushes it to the session's branch (its worktree's, or `piopio/<session>`). The server clones the repository the
  first time (`github.clone`), fetches the branch into a worktree of its own and takes the conversation in
  (`sessions.adoptBuild`). The Mac's own worktree, if it had one, goes to the Trash (its work is on the branch). Coming
  back, the server pushes the same way and the Mac fetches the branch into a worktree in the project. In the sidebar it
  stays under its project.
- **What stays on the Mac:** temporary chats, a chat with an app, anything a coding agent ran, side conversations, and
  everything while it's answering (a move waits for the turn to end). A Cloudflare Worker hosts agents only, so moves
  need a server. A fresh server's commits are by "Piopio" until git has an identity there.

**Shows it works:** `packages/engine/test/server.test.ts`, both engines real: a chat talks on the Mac, moves, answers
from the server through the Mac, is renamed there and the Mac follows, comes back with both turns and runs here
again, then is deleted while there (gone on both). A Build session in a worktree moves with an uncommitted file
(GitHub is a folder of bare repositories, by git's `insteadOf`), the server's worktree has it, `git.status` from the
Mac answers with the server's files, a pull request made through the Mac is opened by the server (a fake API), and it
comes back to a worktree with the server's commit and its uncommitted work.

**The rest of PS3** (the same day, below): the server's own browser, its MCP servers, and Private only. The app still opens
some files by path (the file viewer, Reveal in Finder, pictures a chat made there), which for a session on the server
are the server's and don't open. Not tried against a real server or a real GitHub repository yet (the user's block).

### 16.1 The server's browser, its MCP servers, and Private only

- **Its own browser** (`host/browser.ts`): Chromium, headless, driven over the DevTools protocol (`ws`; no Playwright).
  It answers the same `app.tool` calls for `browser_*` that the Mac app answers, registered as the engine's tool
  server when `piopio-server` finds Chromium (`PIOPIO_CHROMIUM`, the image's `/usr/bin/chromium`, or Chrome on a Mac).
  So chats, Build sessions (with the project preview's console, requests and scripts) and agents on the server browse
  with the Mac off. Each conversation has its own tabs; your profile is a folder in the data folder (sign-ins stay), an
  agent's own profile a browser context while the server runs. The rules are the Mac's: the map's `[e12] role "name"
  @(x,y)` lines, acting only on the sites the engine sends (another site answers `needsSite`, and the engine asks),
  password, code and card fields left out of the map and refused. The image runs it without Chromium's own sandbox
  (`PIOPIO_CHROMIUM_NO_SANDBOX`): the container is the sandbox. *Not yet:* Live View (watching it from the Mac or
  phone), so signing in to a site on the server's profile waits for it.
- **Its MCP servers** (MS3): the `mcp.*` methods take `on: "server"`, and the Mac's engine sends such a call to the
  server as it is. Settings › Tools has **MCP servers on your server**: added, probed, turned on for chats and removed
  there, in the server's own `pi-agent/mcp.json`; they run on the server. A project's `.pi/mcp.json` comes with its
  repository, as before.
- **Private only** (§5, `host/tailnet.ts`, `cloud.private`): Settings › Cloud › **Make Private…**, with a Tailscale
  auth key when the server isn't on a tailnet yet. The server joins: through the machine's own Tailscale when it has one
  (the front door then listens on that address only), or its own `tailscaled` in userspace mode (the image ships it; no
  TUN device, so it works in a container; connections arrive on loopback, where the door then listens). The key goes
  to `tailscale up` in a file only the server's user reads, removed right after, and isn't kept. **The Mac checks it
  reaches the server at its tailnet address before the server closes its public door**, so it can't lock you out; a
  rented machine then moves behind a Hetzner firewall that lets nothing in (`piopio-private`). Make Public reverses
  it. The choice survives restarts (`server.json`). Telegram keeps working (polling); webhooks and OAuth callbacks
  from the web don't reach a private server.

**Shows it works:** `test/server-browser.test.ts` drives real Chrome on this Mac against a local page (map, read, type
read back, the per-site refusal, a secret field left out, select, screenshot, tabs per conversation);
`test/server.test.ts` adds MCP servers for the server from the Mac, and switches Private only both ways with a fake
`tailscale` (refused when the tailnet address can't be reached, with nothing changed); `test/tailnet.test.ts` joins in
userspace mode with fake `tailscale` and `tailscaled` (the key by file, never an argument, the file gone).

**Not verified:** Chromium and Tailscale inside the image (it isn't built yet), a real tailnet, Hetzner's firewall
actions, and an agent on the server browsing a real site.

### The image, built (2026-12-13)

With OrbStack on the Mac, `scripts/server-image.sh` built the image for both architectures (arm64 here is 2.16 GB,
mostly Chromium). Run with `docker run`, it printed its pairing code and fingerprint, ran as the non-root `piopio` user
with Chromium 156, Tailscale 1.106 and git inside, and reported **healthy** (the health check now ignores its own
certificate). A real Mac engine paired with it (the pinned certificate matched the printed fingerprint), moved an agent
up, talked to it and brought it back, and Chromium rendered a page with its scripts inside the container. Published to
ghcr.io by `.github/workflows/server-image.yml` (2026-12-14): a release's `<version>-<build>`, `<version>` and
`latest`, with the repository's own token, then pulled and checked to answer. First published 2026-12-14 (`latest`,
both architectures), public: pulled signed out and answered.


### 16.2 Starting there, several at once (roadmap PAR10, 2026-12-16)

- **New Conversation on Your Server** (a project's menu; "in Your Cloud" with a Worker, on its build machine): the
  session starts on the server from the project's repository on GitHub, at its default branch as it is there (or the
  `base` asked for), on a branch of its own (`piopio/<title>-<6 hex>`) in a worktree. Nothing is pushed from this Mac
  and its folder isn't read: what's only here (uncommitted work, unpushed commits) isn't there. It stays under its
  project on the Mac (`location: "cloud"`) and Bring Back works as for a session that moved. `sessions.startOnCloud`
  on the Mac, `sessions.startFromRepo` on the server.
- **Several at once:** each session has its own branch and worktree. Sessions for one repository share one clone,
  made once even when they arrive together, and git's work in it (fetch, `worktree add`, `branch -D`) runs one at a
  time (`sessions/one-at-a-time.ts`); a server had no lock before, and two moves at once could clone twice or meet
  git's lock.
- **Not yet:** a repository with no clone on the Mac (it needs a place in the sidebar; Clone from GitHub first), the
  phone (K3), and trying one task several ways to pick one (spec 51).

## 17. The Mac Bridge to your server (2026-12-13)

**What happens:** as with Cloudflare (30 §16), the Mac's engine keeps one outbound WebSocket to its server
(`/v1/bridge` on the front door, the owner's token, the pinned certificate), and an agent hosted there uses the Mac's
Apple apps (Calendar, Reminders, Notes, Mail, Shortcuts) through it while the Mac is on. Settings › Cloud says
`This Mac · reachable from your server`.
- **The same rules:** the Mac answers only for its own agents there, with the Apple apps each has on in the Mac's copy of
  its definition. When the Mac is away, the call comes back at once with words for the model (say you'll do it when the
  Mac is back, or set a reminder); nothing is queued. A newer socket replaces an older one; pairing the server again
  closes the old one at its next message.
- **On the server** (`ServerBridge` in `bridge.ts`) the socket is one more of `AppServices`' tool servers, beside its
  Chromium, so hosted agents' Apple tools need nothing new. What waits for the Mac's answers (`BridgeCalls`) and the
  "where you run" prompt (`placeExtension`) are `@piopio/runtime`'s, shared with the Worker; a server's agents now get
  that prompt too (they had none).

**Shows it works:** `packages/engine/test/server-bridge.test.ts`: both engines real, the server behind its TLS front
door. An agent moved to the server adds an Apple Reminder through the Mac (the test client answers as the Mac app, and
gets the agent's grants as the Mac has them); with the Mac's bridge stopped, its call says at once that the Mac isn't
reachable (with the server's Chromium answering tools too), and nothing reaches the Mac app; pairing again closes the
old bridge.

**Not yet:** computer use and the Mac's files through the bridge (30 §16's "not yet" applies here too).

## 18. Update, Back up and Restore (2026-12-13)

**What you do:** Settings › Cloud, with your server paired. **Update** sends it this version of Piopio's server when it
runs another (and this Mac's model key, as before), whatever the path it was set up by: rented, over SSH, or started by
hand. The **Backup** row has **Back Up…** (a file on this Mac, with a password typed twice) and **Restore…** (a backup
and its password).

**Update:**
- The Mac sends the server bundle inside the app (`POST /v1/update`, owner only), as it does to the Worker's build
  machine (30 §18.1). Nothing is downloaded from GitHub or a registry, so it works before releases publish anything, and
  the authenticated, pinned connection to its owner is what vouches for it.
- A version is the engine's with its server's own hash (`bundleVersion`), so two builds never look the same; the Mac
  sends nothing when `/v1/health` already says that version.
- The server unpacks it into `engine/current/` in its data folder (the one before kept in `engine/previous/`) and asks
  to restart. **`piopio-server serve` is now a small supervisor** (`host/update.ts`): the server runs as its child, on
  `engine/current/` when there is one; asked to (exit 75), it starts it again. An update that ends within its first
  minute is moved to `engine/failed/`, the one before runs again, and the Mac says the server couldn't start it. The
  image, the launch agent and the build machine run `server.js serve` as before, so nothing changed on any path.
- The Mac knows the server restarted when the start time `/v1/health` reports changes, then compares the version.
- What it doesn't change: Node, Chromium and Tailscale stay the image's (or the Node an SSH install put there).
  Update over SSH no longer reinstalls (on Linux it needed a published image).

**Back up:** the server stops its engine (so what's copied is consistent), streams its data folder as a tar.gz with a
manifest (`GET /v1/backup`), and restarts. Not in it: the server's identity (owner token, pairing, certificate), its
secrets, its updates and sockets. The Mac encrypts it as it arrives (`host/sealed.ts`: scrypt and AES-256-GCM in 1 MiB
frames, each one's tag covering the header, its place and whether it's the last, so nothing can be reordered, dropped or
cut off); the password, at least 8 characters as the Mac's own backups, never leaves the Mac.

**Restore:** the Mac opens the whole file first (a wrong password or a damaged file changes nothing on the server),
then streams it decrypted (`POST /v1/restore`). The server checks it's a server backup while its engine still runs,
then stops it, moves what it had into `.before-restore-<time>/` (kept for the owner), unpacks the backup beside the
data and moves in only what a backup may hold (never the identity, whatever the archive has), and restarts. It stays
paired, with its keys, and the Mac gives it the model key again.

**Shows it works:** `packages/engine/test/server-upkeep.test.ts`, with both engines real and the server behind its TLS
front door (its restart in the same process): Update installs the bundle (the server's files only) and the server runs
it, a second Update sends nothing; an update that can't start is set aside and Update says so; Back up makes a file with
nothing readable in it; a wrong password touches nothing; Restore brings the data back, keeps what was there aside, and
keeps the owner token, certificate and model key. Also on their own: what a backup holds (an agent's file named like the
server's stays in, the server's own never), a forged archive can't replace the identity, the encryption (round trip,
wrong password, cut off, a flipped bit), and the supervisor itself in real processes (restart, then an update that fails
at its start, set aside for the built-in server).

**Run for real** (2026-12-13): the bundled `server.js` under its supervisor and a real Mac engine. Paired, moved an
agent up, Update (sent and restarted on the new version in about 1.6 s, the agent still there), Back up (41 KB), a
change on the server, Restore (the change gone, the old data set aside), still paired, the agent moved back.

**Not yet:** Docker's image wasn't rebuilt for this run (its entry runs `server.js serve` as before), and the server
keeps every `.before-restore-` folder until the owner deletes it.

## 19. Live View (2026-12-13)

**What you do:** on the page of an agent in your cloud or on your server, **Watch** (as for one on the Mac) opens its
browser beside the chat, live. You see what it does as it does it, and you can take over there: open an address, click,
scroll, type, paste (⌘V types this Mac's clipboard, a password from your password manager say). That's how you sign an
agent in: what you type goes to the site, not to the agent, which then carries on signed in. With no tab yet, Watch
opens a blank one in its profile, so you can sign it in before it needs it.

**How:** one path for both clouds, in `@piopio/runtime`'s `CdpBrowser.live`: Chromium's own screencast (JPEG frames as
the page changes) and its input commands, on the conversation's current tab. Positions travel as fractions of the frame,
so the panel's size doesn't matter; ⌘ goes as Control (the browser there runs on Linux). What you open is checked as the
agent's addresses are (the Worker's no-private rule, the server's).
- **A server** streams its own Chromium (`engine.liveBrowser`); **the Worker**'s agent object streams its Browser Run
  session; each sends `browser.liveFrame` notifications on the socket that asked, and stops when it closes.
- **The Mac** relays (`live-view.ts`): `browser.liveStart` goes to the conversation's socket (an agent's own, or the
  server's for a chat or Build session there), its frames reach the app under this Mac's own id, and a dropped socket
  ends it (the panel offers Watch Again).
- Not Browser Run's own Live View (a Cloudflare-hosted page with a signed link): it serves only the Worker, while this
  serves both, through what both already share. If Browser Run turns out to refuse screencasts, its own Live View is
  the fallback for the Worker (`Cloudflare.getLiveView`, 30 §4.2).
- Agents away from the Mac get one browser prompt (`awayBrowserSection`), for the cloud or the server: they start with
  none of the owner's sign-ins, the owner signs them in with Watch, and how long a sign-in lasts there. A server's
  agents had been given the Mac's (which said their browser was on the Mac).

**Shows it works:** `packages/engine/test/live-view.test.ts`, with both engines real, the server behind its TLS front
door and its Chromium (Chrome here): Watch on a Mac agent is refused (the app's own browser is for that); on one moved to
the server, frames arrive at the Mac (real JPEGs), the owner opens a site, clicks its name field, types the name, Tab,
a password and Return, and the site sees that sign-in; a `file:` address is refused; the agent then reads the page
signed in, in the same tab; Stop ends the frames and its input. `packages/cloud/test/browser.test.ts` does the same
through the Worker (Miniflare driving a real Chrome in place of Browser Run): a private address refused, a site opened,
its button pressed with the keyboard, the agent reads what that did.

**Not yet:** Live View
for chats and Build sessions on the server works in the engine but has no button in the app yet. The phone (K3).
Browser Run's screencast on the account isn't verified.

## 20. Sign-ins that last (2026-12-13)

A sign-in made in Live View (or by the agent) outlives the browser it was made in: a server's restart, which starts a
new Chromium whose agent profiles are fresh browser contexts, and Browser Run's session, which closes after ten minutes
unused.

**How:** `CdpBrowser` takes a cookie jar. Each profile's cookies are put back (`Storage.setCookies`) when its context
first opens in a browser session, before its first page, and saved (`Storage.getCookies`) after each browser tool call
and each thing the owner does in Live View, at most once a second, and when a Live View stops. Session cookies are kept
too (many sites sign in with them); expired ones are dropped.
- **A server** keeps them in `browser/cookies/<profile>.json` in its data folder, mode 600: in its encrypted backups,
  never in the Mac's. When an agent goes back to the Mac, its profile's tabs close and its file is deleted.
- **The Worker** keeps them in the agent's object's storage (`browser:cookies:default`); retiring the agent deletes them
  with everything else.
- The agents' prompt says so (`awayBrowserSection`).

**Shows it works:** `live-view.test.ts` goes on after the sign-in: the cookie is in the agent's file, mode 600; Chromium
stops and starts again; the agent reads the page signed in; it moves back to the Mac and the file is gone. The Worker's
`browser.test.ts` signs an agent in through Live View, ends its browser session, clears the test Chrome's cookies (a
new Browser Run session has none), and the agent opens the site signed in. Both fail with the jar left out.

**Not kept:** a site's local storage and other storage than cookies (a site that signs in that way asks again), and
cookies of the Mac's own browser (each place signs in on its own).

