# Try your app in the simulator

In a project that builds an iPhone, Apple TV or Android app, Piopio can build it, run it in Xcode's simulator and use it as a person would: it looks at the screen, taps, swipes and types, and reads what the app printed. The **Simulator** view beside the conversation shows the simulator live while Piopio works, and you can take over at any moment.

## What you need

- Xcode on your Mac, with an iOS simulator, and a tvOS one for Apple TV apps (Xcode › Settings › Components adds them).
- A project whose app builds for iPhone or Apple TV: an Xcode project, an XcodeGen `project.yml` or a `Package.swift` that names iOS or tvOS, in the project's folder or one folder down.
- For Android: Android Studio (or its SDK, with `ANDROID_HOME` pointing to it) with a virtual device made in its Device Manager, and a project with a Gradle wrapper (`gradlew`) and an app module, in the project's folder or one folder down (as `android/` in Flutter and React Native).

## Ask Piopio to try it

Ask in a conversation of the project, as you would ask someone to check your app:

> Run the app and check that tapping Add a bird counts, and that a name with an ñ goes in.

Piopio builds the app, starts a simulator, installs and runs it, and looks at the screen before it says a change works. It taps, swipes and types by itself, without moving your pointer and without computer use. What the app printed, and any crash, comes back to it too.

Tapping and typing in the simulator is allowed in every mode except **Read only**, where Piopio asks first. Building, starting a simulator and running the app ask in **Ask** and **Read only**, like other commands. Looking at the screen and reading the app's log never ask, so in **Read only** you can still ask how the app looks.

## Watch it in the Simulator view

The **Simulator** view (the iPhone icon at the top of the conversation) opens by itself when Piopio starts a simulator, runs the app or opens a link in it. It shows the screen live, as large as the panel allows, inside the frame of a phone: an iPhone's for iOS, a Pixel's for Android, and a tablet's for an iPad or an Android tablet. The frame turns with the device.

If the project is made during the conversation, in a folder that was empty, the icon appears once its files are there, and Piopio can use the simulator from your next message.

At the top:

- **The device:** the simulator Piopio used last, or before that one for the project: an Android emulator if the project only builds for Android. Click its name to pick another, and the view stays on it instead of following Piopio. The menu lists the devices of the project's platforms first, and the Mac's other simulators under **Other simulators**.
- **More** switches the simulator between light and dark, shuts it down, or opens it in Xcode's Simulator app.

Under the phone, the device's own buttons:

- **Back**, on Android only, goes back a screen.
- **Home** goes to the home screen.
- **Rotate Left** turns an iPhone, iPad or Android device a quarter turn each time, to see your app in landscape. Ask Piopio to turn it too.
- **Comment** pins what should change on the screen, as in [comments on what you see](comments.md).
- **The camera** adds a picture of the screen to your message.

While Piopio uses the simulator, a bar says **Piopio is using the simulator**, a ring shows where it touches, and a caption on the screen says each step. **Stop** ends its turn and leaves the app as it is, for you.

## Read the app's log

Under the screen, the **Log** line shows the newest thing the app printed, for the app Piopio ran last. Click it to open the log, and drag its top edge to make it taller:

- **App** shows what the app printed and its own errors; **Errors** only the errors; **Everything** adds what the system said about the app too.
- The buttons beside it copy the log or clear it.
- If the app crashes, the log opens by itself on **Errors** and says the app quit. The paper plane puts those lines in your message, so you can ask Piopio about them.

## See what it did

In the conversation, the steps Piopio took in the simulator fold into one line. Open it to see each one in plain words ("Tapped “Add a bird”", "Typed “Ana”", "Pressed home"), with the picture of the screen after it, a ring where it touched, and how long it took. A tap says the words on the screen where it touched, or the point when there were none there; the same step done several times in a row is one line, "· 3 times". Click a picture to see it large.

## Apple TV

An Apple TV isn't touched: Piopio moves through your app with the remote, as you would, with the arrows, Select, Menu and Play/Pause. In the Simulator view, a remote sits under the screen, and with the view selected the arrow keys, Return (Select), Esc (Menu) and Space (Play/Pause) work too.

If the project builds for both iPhone and Apple TV, ask for the one you mean:

> Run it on the Apple TV and check that Select on Two opens it.

## Android

Piopio builds the app with the project's own `gradlew`, starts the emulator, installs the app and uses it as on an iPhone: it taps, swipes, types and presses keys, Back among them, and reads what the app printed. Two things are different:

- It types plain letters, digits, spaces and a few signs. For an ñ, an accent or an emoji it tells you instead of typing something else.
- In the Simulator view, an Android device has **Back** beside **Home** under the phone, and Esc on your keyboard is Back too.

The emulator needs a lot of free space: with Android 35 it won't start with less than about 7 GB free on the disk. When it stops while starting, Piopio and the Simulator view say why, in the emulator's words, and tell you to free some space when that's the cause.

## One simulator per conversation

Each conversation keeps the simulator it started or used, so two conversations never tap on the same one. Another conversation gets a free one, or asks you which to use when none is free. The device menu says which simulators another conversation is using.

When you delete the conversation, or it hasn't used its simulator for 30 minutes, Piopio lets go of it and turns off the simulators it turned on itself. One that was already on, or that you started, stays as it was.

## Take over

Click to tap, drag to swipe, and type with the panel selected. As soon as you do, Piopio's turn stops and the bar says **You're using it**. **Hand back** lets Piopio use it again in your next message.

## When it can't show

- **The simulator is off:** **Start** turns it on. If it doesn't start, the reason shows under the button, which becomes **Try again**.
- **The simulator can't be shown here:** Piopio shows the simulator through parts of Xcode that can change with a new version. If yours isn't one it understands, it says why and offers **Open in Simulator**. Piopio still builds, runs and looks at the app in the conversation, and taps through computer use if you turned it on.
