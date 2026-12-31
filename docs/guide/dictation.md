# Dictate instead of typing

You can say what you'd type in any message box, in a conversation, a project, an agent's chat or Quick Chat, and the words land in the box for you to read before you send them. Piopio hears you on your Mac with Apple's own dictation, knows your project's file names and your agents' names, and doesn't keep the audio. This page covers how to start and stop, what Piopio does with your words, languages, and **Settings › Voice**.

## Start and stop

The microphone is at the right of the message box, beside Send.

- **Click** it to start, and click again (or press **esc**) to stop.
- **Hold** it to talk while you hold it. Letting go stops.
- **⌥⌘D** starts and stops in the box you're in. It's also in **Edit › Dictate**.

While Piopio listens, the microphone becomes a red capsule with your level, the time, the language and a stop button, and the box gets a thin red ring. The words appear where your cursor was: in grey while they may still change, then in ink once they're settled. You can type at the same time.

Nothing is sent until you press **↩**. If you press it while Piopio is still listening, it waits for the last words and sends them. With **Send when I let go** on in **Settings › Voice**, letting go of a held microphone sends at once.

Only one box listens at a time. Starting in another box stops the first.

A message you dictated keeps a small microphone after its time, in the line that shows under it when you point at it. Only this Mac shows it.

## What happens to your words

When you stop, Piopio tidies what you said, if your Mac has Apple Intelligence turned on: it takes out filler words and false starts, fixes punctuation and capitals, and writes file names as they're typed. The box says **Tidied** for a few seconds. If you'd rather have the words exactly as heard, press **⌘Z**.

Tidy never translates, summarizes or adds anything. If its version changes more than a few words, Piopio keeps the words as heard instead. Without Apple Intelligence, nothing is tidied and the dictation's own punctuation stays.

In a project, saying a file name works when the file is there: "sessions punto ts" or "sessions dot ts" becomes `sessions.ts`. Words that don't name a file in the project stay as you said them.

Piopio also gives the dictation the words it's likely to hear, so they're spelled right: the project's files and folders, your agents' names, the model you're using, and the words you add yourself.

## Languages

Each dictation listens in one language. The capsule shows it (**ES**, **EN**), and clicking it lets you switch, even while you're speaking. Piopio remembers the language for that conversation, so a conversation you dictate to in English stays in English next time.

The menu offers the language set in **Settings › Voice** and, if you choose one, a second language. Spanish with English terms in it, like "pull request" or "worktree", works best left in Spanish with those terms in your words.

The first time you dictate in a language, your Mac downloads Apple's model for it once. The capsule shows how far along it is, and Piopio starts listening by itself when it's done.

## The first time

The first time you click the microphone, Piopio says what it's about to do, and then macOS asks for permission to use the microphone. If you said no, the microphone explains how to turn it on in **System Settings › Privacy & Security › Microphone**.

Piopio listens only while the red capsule shows, and macOS shows its own microphone light at the same time. The audio is turned into text on your Mac and then dropped. Only the text is kept, in your message.

## Quick Chat

Hold the Quick Chat shortcut (**⌥Space** unless you changed it) and Quick Chat opens already listening. Let go to stop. A short press opens Quick Chat as usual, and its microphone works like the one in any box.

> Hold ⌥Space and say: ¿qué tengo mañana por la mañana?

## Settings › Voice

| Setting | What it does |
|---|---|
| **Language** | The language each dictation starts in. |
| **Also** | A second language in the capsule's menu. |
| **Tidy what I say** | Turns Tidy on or off. On unless you turn it off. |
| **Send when I let go** | Letting go of a held microphone sends at once, without reading it first. Off unless you turn it on. |
| **Hold the Quick Chat key to dictate** | Holding the Quick Chat shortcut opens it already listening. |
| **Words** | Names and terms Piopio should know, such as a library or a person's name, added to the ones it already gets from the project. |
