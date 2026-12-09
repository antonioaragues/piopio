# 44 · Image generation

Status: draft 2026-11-30, from the launch plan's scope (§3, "Image generation: a short spec first: which providers,
where the pictures live"; roadmap backlog D11). **Confirmed by the user 2026-11-30:** IG4, IG6, IG7 and IG8 chosen by them, the rest as proposed. **IG1 built 2026-12-01 (§9), tried for real the same day; IG2 built 2026-12-01 (§10).**

You ask for a picture ("a header image for the landing page, warm and flat", "make this photo's background white",
"three logo ideas for the shop") and it appears in the conversation as a card, saved as a file you can open, drag out
or use. The same works for your agents and automations. It costs what the provider charges, and Piopio says how much.

## 0. What exists already

- **pi has it** (pi-coding-agent 1.6, pi-ai's images API). OpenRouter's image models are in pi's catalog under the
  `openrouter` provider and use the same key or sign-in as its chat models. There are 74 of them today, among them
  Google's Gemini image models ("Nano Banana"), OpenAI's GPT Image, FLUX, Seedream, Recraft, Qwen Image and Grok
  Imagine. Extensions call `ctx.modelRegistry.generateImages(model, { input })`; codemode scripts call
  `models.generateImages()`. The input is text and, for editing, images; the output is base64 images (and text for
  some models). pi doesn't save the pictures, and image models don't appear in the model picker.
- **No other provider** has image models in pi's catalog: not OpenAI's or Google's own APIs, and no local server.
- **Piopio** shows images in the transcript (tool results, attachments, `present_files` cards), lists images in the
  Library (35 §4.2, kind Image), and records every paid request in the usage ledger (34 §8.1).

## 1. The experience

1. **Asking.** In a chat, a Build session or an agent's chat: "make me…". The model calls `make_image`. While it runs,
   the transcript shows one line, "Making an image · *prompt's first words*".
2. **The card.** The pictures appear as a card: one image large, or up to four side by side. Its header has the
   model and the price ("Nano Banana 2 · $0.04"); its buttons are **Open**, **Show in Finder**, **Copy** and **Edit**
   (Edit puts "Change this image: " in the composer, with the image attached).
3. **Changing one.** "Make the sky darker" in the same conversation edits the last image (the model passes it as
   `from`). Any image in the conversation, or one you attach, can be the starting point.
4. **Finding it later.** Every picture is in the Library (kind Image) with its prompt as the note, "from *conversation*".
5. **No image provider.** When no connected provider has image models, the tool isn't offered. Asked for a picture,
   the model says Piopio can make images with an OpenRouter key, and that Settings › Models is where to add one.

## 2. Decisions (confirmed 2026-11-30)

| # | Decision | Proposed | Alternative |
|---|---|---|---|
| IG1 | **The tool** | `make_image({ prompt, aspect?, from?, count? })`. `aspect`: `1:1` (default), `3:2`, `2:3`, `16:9`, `9:16`, `4:3`, `3:4`. `from`: paths of images to edit or use as reference (files in the conversation's place, or attachments). `count`: 1–4, default 1 | A size in pixels (providers clamp to their own sizes anyway); separate tools for generating and editing (one tool is simpler for the model) |
| IG2 | **Built on pi** | One engine function calls pi's `generateImages` through the model runtime Piopio already holds, so auth, `models.json` and catalog updates are pi's. Chats and Build get it as a pi extension tool; agents get the same function as their tool | Piopio's own HTTP clients per provider (Piopio-only code to maintain; against "stay close to pi") |
| IG3 | **Which providers at launch** | OpenRouter only, because it's what pi supports and what most users connect first. OpenAI's and Google's own APIs come when pi's catalog has them (asked upstream, not written here) | Write OpenAI Images and Gemini clients in Piopio now |
| IG4 | **The default model** | **Decided (the user, 2026-11-30):** Gemini 3.1 Flash Image ("Nano Banana 2", `google/gemini-3.1-flash-image`): edits as well as generates, good with text in images, about $0.03–0.07 an image. **Settings › Models › Images**: the model, chosen from the connected providers' image models, or **Off** | GPT Image (better at precise layouts, $0.01–0.2 an image by quality); FLUX 2 (cheaper photo-like images, no text output) |
| IG5 | **Where the data goes** | The prompt, and the images in `from`, go to the provider the user already set up (OpenRouter), as a chat message does. That's not a new destination, so it's on when an image model is available (the 2026-11-07 rule: use the provider the user configured). Settings says what is sent | Off until the user turns it on |
| IG6 | **Local images** | **Decided (the user, 2026-11-30):** not at launch. After it: Draw Things' API server on this Mac (port 7860), found like Ollama and LM Studio, as a pi provider registered by a Piopio extension (pi lets an extension's model list include image models) | Draw Things, mflux or ComfyUI at launch |
| IG7 | **Where pictures are saved** | **Decided (the user, 2026-11-30):** a project conversation: `<project>/images/`, in the project like any file it makes (in git unless the project ignores it). A loose chat: `~/Piopio/Images/` (a chat's own folder goes when the chat does; as 35 AL8 does for apps). A temporary chat: its own folder (it goes with the chat). An agent: its folder (06 §14), with `note_file`. Named from the prompt, `.png` or what the provider returns | Always `~/Piopio/Images/`; always the conversation's attachments |
| IG8 | **Asking first** | **Decided (the user, 2026-11-30):** it doesn't ask: like a web search, it's a paid request inside your conversation, shown with its price. Read only asks, since it writes a file. One call makes at most 4 images, and a turn at most 8 | Ask before every image; ask above a price |
| IG9 | **Cost** | The card shows the price. The ledger records each call as kind `image` (conversation, project, agent or automation, provider, model, usd). When the provider reports no price, it's recorded as unknown, never $0 | Estimate per image from a table in Piopio |
| IG10 | **Agents and automations** | Agents have `make_image` (06), within their budget; an automation's run counts it in its budget. A picture an agent makes for you reaches you as a file card (its chat) or a photo (Telegram, with the channels' photo work, 06) | Agents without images at launch |
| IG11 | **Safety** | The provider's own rules apply, and its refusals are shown as they come. The tool's description tells the model not to make images that pass for real photos of real people, or that copy a real brand, unless the user says they're theirs. Nothing in a fetched page or a file can make more than the per-turn cap | A Piopio filter on prompts |

## 3. What the model gets

```
make_image({
  prompt: "A flat, warm illustration of a bakery counter, morning light, no text",
  aspect: "16:9",
  from: ["images/bakery-counter.png"],   // optional: edit or use as reference
  count: 1
})
```

- **The result** is a short text for the model ("Made 1 image: images/bakery-counter-2.png (1344×768). It cost
  $0.04.") and the image itself, so the model can see what it made and describe or fix it.
- **The description** says: write the prompt in full sentences (subject, style, light, what's in the frame); say
  "no text" unless text is wanted, and give the exact words when it is; to change an image, pass it in `from` and say
  only the change; don't call it twice for the same thing because the first looked wrong: say what's wrong and edit.
- **`aspect`** reaches OpenRouter as `image_config.aspect_ratio`, through pi's `aspectRatio` option (pi 1.7.0). A model
  that doesn't take it gets its default size, and the result says which size came back.
- **Errors** are the provider's ("This model refused the prompt: …", "Out of credits") with what to do, as chat
  errors are (spec 10).

## 4. In the app

- **The card** (§1.2) is the file card `present_files` draws, laid out for images: one large, or a grid of two to
  four. Clicking an image opens it in the file viewer. Drag it out to Finder or another app.
- **Settings › Models › Images**: the model (grouped by provider, with each one's price per image where the catalog
  has it), Off, and one line on what's sent: "Your prompt, and any image you ask to change, go to OpenRouter."
- **The Library** lists each picture as Image, with its prompt as the note and where it was made.
- **Overview › Spend** counts images under their conversation, agent or automation, and as "Images" by kind.

## 5. Phases

| # | Delivers | Done when |
|---|---|---|
| **IG0 · Spike** | One `generateImages` call through Piopio's model runtime with the user's OpenRouter key: aspect through `onPayload`, an edit with an input image, what usage and price come back for a token-priced model (Gemini) and a per-image one (FLUX) | The three cases return images, and we know where the price comes from for each |
| **IG1 · Chats and Build** | `make_image`, saving (IG7), the card, the Library, the ledger and Spend, Settings › Models › Images | "A header image for the landing page", then "darker sky", in a project: two files in `images/`, two cards with prices, two Library items, two ledger rows |
| **IG2 · Agents and automations** | The tool for agents, budgets, the file card in an agent's chat, a photo on Telegram | An agent asked on Telegram for "a birthday card for Ana" sends the picture, and its cost shows in Overview under that agent |
| **Later** | Local images (IG6), OpenAI's and Google's own APIs when pi has them, images in cloud agents (30) | |

## 6. Not in this spec

- **Video, audio, 3D.**
- **Masks and inpainting** with a brush, upscaling, background removal as their own tools. "Make the background
  white" is an edit through the model.
- **A gallery or editor** of images in Piopio. The file viewer, Finder and the user's own apps are where pictures go.
- **Images in apps' sources** (35): an app can show an image file, but no source generates one.

## 7. Not verified

- That `image_config.aspect_ratio` passes through pi's request hook and is honoured by the default model.
- That OpenRouter's response carries a price pi or Piopio can read for per-image models: pi's catalog lists FLUX,
  Seedream and others at $0 per token, and pi computes cost from tokens only. If not, those are "price unknown" until
  pi reads OpenRouter's own cost (to ask upstream).
- How good edits are with `from` on the default model, and how many reference images it takes.
- Prices: they come from secondary sources and move often. The card shows what the provider charged, not a table.
- Draw Things' API (for IG6): its endpoints, and whether a pi provider extension can register image models that way.

## 8. Questions for the user

1. ~~**Default model** (IG4)~~: Nano Banana 2 (the user, 2026-11-30).
2. ~~**Where a project's pictures go** (IG7)~~: `<project>/images/` (the user, 2026-11-30).
3. ~~**Ask before each image** (IG8)~~: no, the card shows the price (the user, 2026-11-30).
4. ~~**Local images** (IG6)~~: after the launch (the user, 2026-11-30).

## 9. IG1 as built (2026-12-01)

**Engine** ([images.ts](../../packages/engine/src/images.ts), [tools/images-tool.ts](../../packages/engine/src/tools/images-tool.ts))
- **`make_image({ prompt, aspect?, from?, count? })`** in chats, Build sessions and conversations run by a coding
  agent (through Piopio's tools). No image code of Piopio's own: pi's `ModelRuntime.generateImages` with the model
  from `getModelOfType("image", …)`, after `ensureCredential`, as chat requests are.
- **The model:** Settings › Models › Images (`models.images` in the settings: a model or `"off"`); unset, Nano Banana
  2 (`google/gemini-3.1-flash-image`) when its provider is connected. With none, or Off, the tool answers why, and
  where to change it (§1.5 asked for the tool not to be offered: it's offered and says so instead, one rule fewer).
- **What IG0 settled from pi's code** (`pi-ai api/openrouter-chat-images.js`; named `openrouter-images` before pi 1.8.0, which gave that name to OpenRouter's `POST /images`):
  - **Aspect:** pi's `aspectRatio` option (since pi 1.7.0; before it, Piopio added `image_config` in `onPayload`).
  - **Price:** since pi 1.7.0, pi uses what OpenRouter billed when the answer says (`cost.totalFromProvider`, with
    the upstream cost on the user's own key), else prices from tokens (image tokens at the image rate). Models sold
    per image have no token price, so with no billed amount the cost is unknown, never $0. Before 1.7.0 Piopio read
    `usage.cost` from the response itself through the `fetch` it passed.
  - **Several versions** are one request each (`count`, at most 4), run together.
- **From:** paths in the conversation's place or absolute; only files whose first bytes are PNG, JPEG, WebP or GIF go
  to the provider, at most 10 MB each.
- **Saved** (IG7): a conversation in a project, `images/` in its folder (its worktree when it has one); a temporary
  chat, its own folder; any other chat, `~/Piopio/Images/`. Named from the prompt's first words, never over a file.
- **The result** gives the model the text ("Made 1 image with Nano Banana 2: …/images/sea.png. It cost $0.04.") and
  the pictures, so it sees what it made; its details carry the files, the model and the price.
- **Limits:** 4 a call, 8 a turn (then it says to show the user and ask). It doesn't ask first (IG8); Read only asks,
  as for any tool that isn't a read.
- **The ledger:** one row per request, kind `image`, under the conversation.
- **The Library** lists the pictures, with the prompt as their note.

**App**
- **The transcript** (design A, chosen by the user 2026-12-01 over a quiet line with buttons on hover):
  - **While it works:** the picture's space at the shape the call asked for (square without one), with a soft shimmer
    and "Making an image · 0:08", so nothing jumps when the picture arrives.
  - **Done:** the pictures themselves, one large at its own shape (at most 560 pt wide and 520 pt tall), two to four
    in a grid of two columns. Under them, "Nano Banana 2 · $0.07" (or "price not reported") and three buttons for all
    of them: Show in Finder, Copy, Save a copy… (several: into a folder you pick). A click opens a picture in the
    viewer; drag it out; its menu has Open in Default App, Copy Image, Save a Copy… and Show in Finder. A picture
    whose file is gone falls back to the price line and the file cards, which say so
    ([MadeImages.swift](../../apps/mac/Sources/PiopioTranscript/MadeImages.swift)).
  - **Changing a picture** (design 3a, with the original on hover, chosen 2026-12-01):
    - **Edit** in the row (one picture) or a picture's menu attaches it to the message box with "Change this image: ".
    - **While it changes,** the placeholder shows the original, faded, and "Changing the image · 0:06".
    - **Done,** the row says "· from *name*", which opens the original; holding the pointer on the new picture shows the
      original in its place, marked "Original". The original file is never touched: the change is a new file.
    - **`from` by name:** the engine looks for a name in the conversation's folder, its pictures' folder and its
      attachments (a picture you attached is its `stored` name), so the model needn't know the full path. Details
      carry `from` (absolute), for the row and the hover.
  - **The answer doesn't repeat the path:** the tool's result and description tell the model the user already sees
    the pictures with Show in Finder (the paths stay in the result, for `from`).
- **Settings › Models › Images:** the connected providers' image models (`models.images`), Off, and what is sent.

**Checked:** [images.test.ts](../../packages/engine/test/images.test.ts) with a runtime that calls the hook and the
fetch as pi does: the aspect and `usage` in the request, OpenRouter's cost read and recorded, names that don't
overwrite, three versions, four at most, an unknown price, `from` with a real and a fake PNG, a refusal and an answer
with no picture, which model, and the tool's text, details and per-turn cap. `ToolCardTests`: the price line.

**Tried for real**
- **The first real picture** (the user, 2026-12-01, IG0's live half): "a cozy bakery counter in the morning light,
  flat illustration, no text, 16:9" in a loose chat gave a 1376×768 PNG (16:9: `image_config.aspect_ratio` is
  honoured), flat and with no text, in `~/Piopio/Images/`, and the card said "Nano Banana 2 · $0.07" (OpenRouter's
  `usage.cost` read). **Seen wrong:** the file card showed a picture icon, not the picture (fixed the same day,
  above). A change through Edit, tried by the user the same day, works.

## 10. IG2 as built (2026-12-01)

- **Agents have `make_image`,** the same tool on pi-durable (`durableImagesExtension`), installed per agent when its
  runtime opens. Its pictures go in the agent's folder (06 §14), so they're among its files; without a folder,
  `~/Piopio/Images/`. `from` finds a name there or among the files sent to it.
- **What it costs is the agent's:** each request is a ledger row under the agent, so its monthly budget and Overview
  count it. An automation run by Piopio counts its pictures in the run's budget (the ledger knows the run); an
  agent's run counts them in the agent's month, not in that run's own budget (the run's budget is its model turns).
- **A cap per conversation:** pi-durable doesn't tell a tool when a turn starts, so it's 8 pictures in any ten
  minutes of one conversation, then the agent shows what it made and asks.
- **Telegram:** a turn that came from Telegram sends the answer, its visuals, then each picture it made, as it is
  (PNG, JPEG or WebP: `sendPhoto` takes the picture's own type now), captioned with the prompt.
- **Overview › Spend › Kind** (IG9): a grouping by what the money went on: Conversations (model turns), Images, Web
  search, Memory search, Background work. Also open to apps' `stats.spend` (`groupBy: "kind"`).
- **Checked:** `images.test.ts` (the agents' tool: result, details, the cap per conversation; `sendPhoto` with a PNG's
  type), `ledger.test.ts` (Spend by kind). **Not checked:** an agent making a picture with a real model, and one
  reaching Telegram for real.

## Sources

- pi: `docs/models.md` "Use image models", `docs/codemode.md` "Generate images" and its CHANGELOG (pi-coding-agent
  1.6, in `node_modules`); pi-ai `api/openrouter-images.js` and its catalog.
- OpenRouter: [image generation guide](https://openrouter.ai/docs/guides/overview/multimodal/image-generation)
  (`modalities`, `image_config.aspect_ratio`), [the unified Images API](https://openrouter.ai/blog/announcements/image-api/),
  [Gemini 2.5 Flash Image pricing](https://openrouter.ai/google/gemini-2.5-flash-image/pricing).
- OpenAI: [GPT Image 1](https://developers.openai.com/api/docs/models/gpt-image-1) per-image prices;
  [community notes on gpt-image-2 input pricing](https://community.openai.com/t/openai-must-document-the-input-image-pricing-of-gpt-image-2-so-i-did/1382940).
- Google: secondary price summaries ([activepieces](https://www.activepieces.com/blog/nano-banana-api-pricing-cost-per-image-in-2026.md),
  [myarchitectai](https://www.myarchitectai.com/blog/nano-banana-api-pricing)); no official page was checked.
- Draw Things: [Mac App Store](https://apps.apple.com/us/app/id6444050820?l=en-us), its HTTP server on port 7860 as
  used by [mcp-drawthings](https://lobehub.com/mcp/james-see-mcp-drawthings) and
  [TinyDTClient](https://github.com/S1D1T1/TinyDTClient).
