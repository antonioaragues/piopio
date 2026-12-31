# Comment on a visual or a page

When Piopio shows you a visual (a chart, a few designs to pick from) or makes an HTML page, such as a mock of a screen, you can open it beside the conversation, put pins on what should change and write on each one. The same works on your own web app, in the Browser's preview of a project, and on your iPhone or Android app in the Simulator view. Piopio gets all your comments together, with where each one is, makes the changes and answers on every pin. You see the result in the same place, close what's right and keep commenting on what isn't.

## Open it beside the conversation

Click **Open** on a visual's card, or click an HTML file Piopio made or names. It opens in the **View** tab of the conversation's right column, next to the conversation, so you can read and comment at the same time. Drag the tab's left edge to make it wider.

The View tab follows the newest version: when Piopio draws the visual again with the same title, or changes the file, it shows the new one and the pins stay where they were.

In an agent's conversation, a visual still opens in a window of its own, without comments.

## Comment on your web app

In a project conversation, when your app runs on a local address that the conversation started (`npm run dev`, say) and opens in the **Browser**, the Browser's bar has the comment button next to the address. It works as in the View tab, on the real page: clicks don't reach your app while you comment, so a button doesn't do what it does. When Piopio changes your code and the page reloads, each pin finds its element again, even if the page moved around it.

Each page of your app has its own comments, by its address without what comes after `?`. Only the project's own preview has comments: other websites don't. In your app, C stays your app's key: use the button to start commenting, and Esc to stop.

## Put pins on it

1. Click **Comment** at the top of the View tab, or press C on the page (not while you type in one of its fields).
2. Move the pointer: what's under it is outlined, with what it is and its name ("button · Save").
3. Click to pin a spot, or drag to mark an area. Write what should change, and press Return.

Hold ⌥ while you click to add that element to the message you're writing instead, without a pin: what it is and a picture of it go with your message, for a question about it ("where does this number come from?").

Each pin you haven't sent is hollow. Click it to change what you wrote, or **Delete** to take it away. Esc closes a pin with nothing written. While you comment, clicks don't reach the page: press Esc, or click **Comment** again, to use the page as usual.

## Send them together

The bar under the page counts your drafts. Add a note for all of them if you want ("and keep it under 800 px high"), then click **Send** or press ⌘Return.

Your comments go to the conversation as one message: "3 comments on Settings · B", one line for each, with a picture of each spot. Piopio gets more than the picture: which element each pin is on, how it looks, and a picture of the whole view. If Piopio is busy, the message waits for its turn, like any other.

## Read the answers

Piopio answers on each pin, and the dot on its corner says how:

- **Green:** done. Click the pin to read what it did.
- **Yellow** (the colour of what waits for you): a question for you. Write your answer in the pin and press Return; it goes with your next send.
- **Grey:** not done, with the reason.
- **A ring:** sent, and Piopio hasn't answered yet.

Piopio can ask too. While you have a visual, a page or your app open to comment on, Piopio may put a **blue pin** of its own on one part of it with a question ("Primary or secondary?"), when the choice is yours to make. Write your answer in that pin and press Return: it goes with your next send. Piopio never opens the View tab or the Browser by itself to ask.

Only you close a comment: **Resolve** in its pin, or **Resolve done** in the bar for every done one at once. Resolved pins leave the page. The list icon at the top shows every comment on what you're viewing, resolved ones too; right-click one to reopen or delete it. A comment whose spot is no longer on the page says so there, and its pin doesn't move to something else.

## Comment on your iPhone or Android app

In the [Simulator view](simulator.md) of a project conversation, the comment button sits in the bar under the phone, next to Rotate. Click it, then click or drag on the device's screen: your clicks make pins instead of tapping the app, and the bar under the screen sends them as on a page.

An iPhone's screen is a picture, not a page, so there a pin holds on to the words under it (a button's title, a label): Piopio reads them from the screen, and gets them with where they are. An Android device says what's on its screen, so there a pin holds the element itself: its words, what kind of control it is and its id in your app, which Piopio gets too, and an icon with no words is found by its id. When the app changes and those words move, the pin moves with them; when they're no longer on the screen (another screen of the app is showing), the pin hides until they come back. A pin away from any words stays where you put it. Piopio changes your app's code and runs it again to answer.

An Apple TV has no comment button, as it isn't touched.

## See what changed

When Piopio marks a comment done, Piopio takes a picture of that spot a moment later, once the page shows the change. The pin's thread then has two small pictures side by side: **Before**, the spot as you sent your comment, and **After**. Click one to see both larger. If the page isn't open when the answer arrives, the after picture is taken the next time you open it.

The clock button at the top shows the whole page as it was when you last sent comments on it, over the page as it is now. Click it again, or click the picture, to go back.

The comments belong to the conversation: they're there when you come back to it, and another conversation doesn't see them. When you export the conversation, its comments come at the end as a list, each with its number, what it's on, how it stands and its thread. On your phone, a message of comments reads as the same short list, and its pictures show by name.

## Not yet

- Comments on other websites.
- Commenting from your phone.
