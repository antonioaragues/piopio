# Between conversations (2026-12-28)

Designs for [spec 64](../../spec/64-between-conversations.md): a conversation notices when another is on the same subject
or files, and you can ask it to tell that one something, or to go on when it finishes or commits. Confirmed by the user
the same day; nothing is built. Its contents are invented.

`Between.html` opens in a browser, light and dark:

- **It notices:** you ask about something another conversation has; it's about to change a file another has halfway; and
  Commit, with another's files apart.
- **It tells and waits:** four moments, from asking to going on by itself. The sidebar's two rows and the names in the
  conversation switch between the two sides.
- **Other cases:** which one you mean, the other needs you, it finished without a commit, a commit on another branch,
  narrower permissions, and a message that can't go.

What's new to see is small: a grey line that says whose a file is, a group in Commit, the line on top of the message box
while it waits, and a grey line for each message. The rest is what the app has: the grey lines of side conversations, the
yolk tray, the place where queued messages show.
