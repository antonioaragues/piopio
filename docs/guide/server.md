# Keep working with your Mac off

Agents and conversations normally stop when your Mac sleeps. Move them to a server or a Cloudflare account of yours, and they keep going.

This is the newest part of Piopio. Start with something you can afford to have stop.

## Choose where

| | Cloudflare | Your own server |
|---|---|---|
| **Good for** | Agents and conversations, with nothing to look after | Projects too, or if you already have a machine |
| **You need** | A Cloudflare account | A Linux server or another Mac that’s always on |
| **You pay** | Free to try, $5 a month for daily use | Nothing if you have one |

What the models use is paid separately. Both options use OpenRouter, so [connect it](connect-a-model.md) first. Piopio gives your key to the place you choose, so your agents can answer from there.

You can have one of the two connected at a time.

## Set it up

Go to **Settings** › **Cloud**.

**With Cloudflare:** press **Continue with Cloudflare**, sign in through your browser and allow Piopio. It does the rest, and you can close the window while it works. If you can’t sign in that way, choose **Other ways** there to use an API token.

**With your own server:** press **Set Up a Server…** and choose how:

- **With SSH**, if you can already connect to the machine from your Mac with a key. Piopio checks it, tells you what’s missing and installs itself.
- **With one command**, if the machine has Docker. Copy the command, run it there and type the code it shows you.
- **Rent one at Hetzner**, if you don’t have a machine. You see the price before you rent it, and Hetzner bills you until you delete it.

## Move an agent

Open the agent, then **Details**, and choose **Move…** beside **Runs on this Mac**. Before moving it, Piopio shows what will change.

- **It keeps** its instructions, its memory, its scheduled automations and Telegram. [Slack](channels.md) goes with it to a server, but not to Cloudflare yet.
- **It may change model.** Models on your Mac and those from a subscription can’t go with it, so it uses one from OpenRouter.
- **It uses your Mac’s apps only while your Mac is on.**
- **Automations that wait for a file or an email stop** until it comes back.

To return it, choose **Move…** in the same place.

## Move a conversation

Open the conversation’s **…** menu and choose **Continue in Your Cloud…**, or **Continue on Your Server…**. Say what it should do next and close your Mac. When you’re back, choose **Bring Back to This Mac**.

In a project, both are also in the **Summary** column: press **This Mac**, beside **Runs on**. If the conversation can’t move, the menu says why.

Conversations that have used Claude Code, Codex or Antigravity can’t move.

**A conversation in a project** needs your own server and a repository on GitHub. Sign in to GitHub on the server too, from **Settings** › **Cloud**. Piopio sends the work there as a branch. If your repository is public, anyone can see that branch.

On a server you set up in Docker with this version or a later one, the project’s files and the commands your agent runs are kept apart from your keys. If you delete a conversation there with work you haven’t committed, its files stay on the server.

**If it needs your permission** while it’s there, it waits for you. You’ll find the question on **Home** and in the conversation, as with any other. A conversation that’s working or waiting can’t come back yet: answer it, or press **Esc** to stop it, and then bring it back.

**Any other conversation** can go to either place. On Cloudflare it can search and read the web, but its files stay on your Mac until it returns.

## Move a factory

A [factory](factories.md#move-it-to-your-server) can go to your own server too, and turn issues into pull requests with your Mac closed.

## Keep it up to date

When you update Piopio on your Mac, go to **Settings** › **Cloud** and press **Update**. On Cloudflare the button is there only when your cloud runs another version.

Update too if you change your OpenRouter key. If you don’t see the button, **Update** is in the **…** menu.

On Cloudflare your sign-in can expire, and then **Update** says so. Press **Sign In to Cloudflare Again…** under the message, or in the **…** menu, and choose the same account. Your agents and conversations there stay as they are.

## Switch to the other one

Piopio uses one cloud at a time. After you bring everything back to your Mac, open the **…** menu in **Settings** › **Cloud** and choose **Switch to Your Own Server…** or **Switch to Cloudflare…**. Piopio asks first, because it disconnects the one you have before you set up the other.

## Stop using it

**First bring back every agent, conversation and factory.** While any is still there, Piopio won’t disconnect or delete the server, and it tells you which ones are left. To return a conversation, open its **…** menu and choose **Bring Back to This Mac**. For a factory, it’s in its **Setup**.

**If the server or account no longer answers,** you can’t bring anything back. Choose **Disconnect**: Piopio tells you what you’ll lose and asks before it goes on. If the server answers again later, connect to it before you set up another one, and what was there is back. A server you rented costs money until you delete it, so if Piopio can’t, delete it in Hetzner’s console.

Then go to **Settings** › **Cloud**:

- **On Cloudflare:** disconnecting doesn’t delete what’s there. To delete it, remove `piopio-cloud` from your Cloudflare account.
- **On a server you set up with SSH:** choose to remove the server. Piopio deletes itself and its data, and leaves the machine as it was.
- **On a server you rented:** delete it from Piopio, and Hetzner stops billing you for it.
- **On a server you set up with the command:** stop it on that machine, then disconnect it in Piopio.

## Who can see your data

It’s in your account or on your machine, and the makers of Piopio have no access to it. The company that hosts it stores it, and OpenRouter receives what the models need to answer, as it does from your Mac.
