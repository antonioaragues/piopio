# VC0 · Dictation, tried on this Mac (spec 42 §10)

**Status:** the harness is built and tried with system voices (2026-12-31). **Your voice hasn't run yet:** that's
the part below that needs you, about 15 minutes. Talk mode's questions (echo, speaking) are left for VC3.

VC0 answers what dictation (VC1) rests on, before anything goes into the app:

1. Which of Apple's two on-device transcribers to use: `SpeechTranscriber` (the new model) or `DictationTranscriber`
   (the system dictation's).
2. Whether the project's words help (`AnalysisContext.contextualStrings`, spec 42 §5).
3. How it does with Spanish that has English terms in it, and whether that needs §7's local or cloud model first.
4. How long the words take to appear while you speak, and to settle after you stop.
5. Which permissions it needs.

## The probe

`VoiceProbe/` is a package of its own (macOS 26 and later, the analyzer's first version), so the spike doesn't touch
`apps/mac/Package.swift`. It's read only: audio stays in the folder you give it.

```bash
cd docs/spikes/vc0/VoiceProbe && swift build
```

| Command | What it does |
|---|---|
| `check` | Microphone and Speech Recognition permissions, the languages each transcriber has, what's installed |
| `install [locale…]` | Downloads both models for those languages (es-ES and en-US by default) |
| `record <dir>` | Shows each sentence of `sentences.tsv` and records you saying it as `<id>.wav` |
| `synth <dir>` | The same sentences said by Mónica and Samantha, to try the harness without you |
| `score <dir>` | Every recording through both transcribers, with and without `words.txt`: writes `<dir>/scores.md` |
| `file <audio>` | One file, with `--engine`, `--locale`, `--context` |
| `mic` | Live from the microphone: each volatile (grey) and final result as it comes, and how long the last final takes after you press Enter |

`sentences.tsv` holds the twenty sentences: eight Build prompts with file names and English terms, four chats, four
notes to agents with mentions, and four in English. `words.txt` is the vocabulary the app would build from the
project (§5). The score folds case, accents and symbols, and counts "sessions punto ts" the same as `sessions.ts`, so
it measures the words, not the formatting Tidy will do.

## What needs you (about 15 minutes)

Run it from Terminal, which will ask for the microphone the first time. Speak as you would to Piopio, at your normal
pace and with your usual mic (the MacBook's, or headphones).

```bash
cd docs/spikes/vc0/VoiceProbe && swift build && .build/debug/VoiceProbe record ~/Desktop/vc0
```

```bash
.build/debug/VoiceProbe score ~/Desktop/vc0
```

Then two live tries, saying b01 once with each transcriber and pressing Enter as soon as you finish:

```bash
.build/debug/VoiceProbe mic --engine speech --context
```

```bash
.build/debug/VoiceProbe mic --engine dictation --context
```

The recordings stay on your Desktop. They aren't committed; only the numbers go into `docs/research/voice.md`.

## What the system voices showed (2026-12-31)

The twenty sentences said by Mónica (es-ES) and Samantha (en-US), 16 kHz, through `score`:

| Kind | Transcriber | Words | WER | Terms found |
|---|---|---|---|---|
| all | speech | no | 18.6 % | 26/56 |
| all | speech | yes | 18.6 % | 26/56 |
| all | dictation | no | 24.8 % | 22/56 |
| all | dictation | yes | **18.6 %** | **33/56** |
| build | speech | no / yes | 32.1 % | 5/28 |
| build | dictation | yes | 35.7 % | 7/28 |
| chat | both | both | 1.7 % | 7/7 |
| agent | dictation | yes | 8.0 % | 11/12 |
| en | dictation | yes | 11.3 % | 8/9 |

A Spanish system voice says English terms with Spanish sounds ("Claude God", "merch"), so the Build rows are worse
than a person will be; your recordings are what decide. What they already show:

1. **`SpeechTranscriber` ignores the words.** Its results with and without `contextualStrings` are identical, sentence
   by sentence. **`DictationTranscriber` uses them:** terms found go from 22 to 33 of 56, and "Provider" becomes
   "provider order", "Kodex" becomes "Codex". For dictation, where the project's words are most of the value (§5),
   that favours `DictationTranscriber`.
2. **Plain Spanish is nearly perfect with both** (chat 1.7 %, one word in 59).
3. **`DictationTranscriber` drops the last words when the audio ends right after them,** even after
   `finalizeAndFinish`: "…antes que" without "Claude Code". With 0.8 s of silence after the speech it hears them. The
   app has to feed a short silence after you stop (the probe's `mic` does, `VC0_PAD=0` turns it off) before the text
   settles.
4. **No Speech Recognition permission is needed.** Files transcribe with it never asked; the microphone is the only
   prompt (to confirm with `mic`).
5. **Fast:** a sentence of 3 to 5 s takes 100 to 700 ms, far faster than real time, so finishing after you stop is
   short. The first use of a language downloads its model (en-US: 14 s); `AssetInventory.status` says "supported, not
   downloaded" for languages already in `installedLocales`, so the app should ask for an installation request rather
   than trust that status.
6. **Mentions:** `DictationTranscriber` wrote "arroba Contable" as `@Contable` by itself; `SpeechTranscriber` wrote
   "contable".
7. **macOS 27 adds `CaptureInputSequenceProvider`,** which feeds the analyzer from a capture device directly. The probe
   uses `AVAudioEngine` and a converter instead, which works from macOS 26, so dictation doesn't need 27.

**Leaning, before your voice:** `DictationTranscriber` with the project's words, the progressive preset for the grey
text, and a 0.8 s silence after you stop. If your Build sentences stay above about 15 % with it, §12 question 3
(a local Whisper-class model or a cloud transcriber) comes before VC1 instead of after.
