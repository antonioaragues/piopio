# Change how Piopio looks

Piopio comes in grey, but you can give it other colours or make your own theme, make it light or dark, let your desktop show through the sidebar, pick the colour of what waits for your answer and make the conversation's text bigger. All of it is in **Settings › Appearance**, and the whole app changes as you choose, with a preview beside the choices.

## Pick a theme

A theme sets the colours of the whole app: the window, the text, the lines and the links. It changes no layout.

| Theme | What it's like |
|---|---|
| **Piopio** | As it comes, in grey. Links follow the accent colour you chose for your Mac. |
| **Paper** | Warm, like a page. |
| **Slate** | A cool blue-grey. |
| **Ember** | Retro and earthy. |
| **Nocturne** | Dark and purple. Always dark. |
| **Midnight** | Pure black, for OLED screens. Always dark. |
| **High contrast** | Darker text and stronger lines, so even the greyest text reads well. |

## Make your own theme

Your own themes sit under **Yours**, after Piopio's, and you pick them the same way. Each is a file in your Themes folder (**Open Themes Folder**, beside the title, opens it).

The easiest start is **New theme…**: it copies the theme you're using into a new file, picks it, and opens it in your editor (the one in **Settings › General › Open files in**). Change a colour, save, and Piopio changes at once.

A theme file names its colours for light, for dark, or both. With only one, the theme stays that way, as Nocturne stays dark. Only `window` and `text` are needed; Piopio works out the rest from them.

```json
{
  "name": "Solarized",
  "note": "Calm, low contrast",
  "light": { "window": "#FDF6E3", "text": "#073642", "link": "#268BD2" },
  "dark": { "window": "#002B36", "text": "#EEE8D5" }
}
```

| Name | What it colours | Left out |
|---|---|---|
| `window` | The page: conversations, Home, every page | Needed |
| `text` | Answers, titles and the main button | Needed |
| `sidebar` | The sidebar and side panels | A step from `window` |
| `card` | The message box and the cards that need you | A step from `window` |
| `bubble` | Your messages and code blocks | A little `text` in `window` |
| `secondary` | Subtitles and quiet text | `text`, half into `window` |
| `faint` | What Piopio did, such as "Read 2 files", and hints | `text`, further into `window` |
| `lines` | Hairlines, edges and hover fills | `text`, faint |
| `link` | Links and the caret | Your Mac's accent colour |
| `waiting` | What waits for you | Yolk |

Write colours as `#RRGGBB` or `#RGB`. If a file has a mistake, it stays under Yours and says what's wrong, with a way to open it. If its text would be hard to read, its tile says so, and you can still use it.

## Light or dark

Under the themes, beside the name of the one you chose, pick **System**, **Light** or **Dark**. System follows your Mac; Light and Dark keep Piopio one way whatever your Mac does. The choice is the same for every theme, so it stays when you switch.

Nocturne and Midnight are always dark, and say so there instead. Your choice comes back when you pick another theme.

## Let the desktop show through

Turn on **Translucent sidebar** and the sidebar, and the edge of the window around the conversation, show your desktop behind them, blurred, as Finder's sidebar does. The theme's colour stays over it, and the conversation itself stays solid, so it reads as before. If **Reduce transparency** is on in your Mac's Accessibility settings, the sidebar stays solid.

## The colour of what waits for you

When Piopio needs you, such as to approve a command or answer a question, it marks it with one colour: the box in the message field, the card in a conversation and the dot beside the conversation in the sidebar. Each theme has its own. Under **Waiting on you**, keep the theme's, or pick yolk, sky, rose, mint or tangerine.

## Make the text bigger

**Text size** changes the answers, your messages and the code in them, in conversations and in Quick Chat. The rest of the app keeps its size.

The terminal keeps its own dark colours in every theme.
