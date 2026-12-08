---
title: Android
description: Install and use the Android app, local shell, navigation, and file transfer.
---

# Android

![Quick Connect on Android](/images/android-home.png)

Install the signed APK from GitHub Releases. Android 13+ back navigation closes dialogs, Command Palette, the drawer, and Inspector before moving through page history.

## Mobile controls

- Use **Home / Connections / SFTP / Terminal / Menu** in the bottom navigation to switch screens. The navigation and header hide while the keyboard is open, leaving more room for input.
- On the terminal screen with a session open, a top bar with the session name and its destination replaces the bottom navigation and the header. The button at its left opens the drawer to move to another screen; **…** at its right also holds Find.
- Connections switches between the list and editor. Rotating a phone keeps this single-pane layout.
- On a phone held sideways (less than 480px tall), the bottom navigation becomes a vertical rail at the left edge, so the screen's height goes to the page. SFTP leaves out the Transfer Manager row while nothing is being transferred.
- On a tablet held upright (600px wide or more), the drawer stays open at the left and the bottom navigation is centred under the page, so you can see your sessions while moving between them.
- Terminal scrolling continues with deceleration after a swipe. Touching again stops it; selection and leaving the screen also stop momentum. The system's reduced-motion preference is respected.
- Esc, Tab, Ctrl, and arrows occupy one row of extra keys. Open “…” for Alt and symbols. Double-tap Ctrl, Alt, or Shift to lock it; a locked key is underlined. An arrow joystick that sends arrows as you push it can take the place of the four arrows. The keys remain available in landscape and preserve terminal input focus.
- Tapping the terminal:
  - A URL or path opens a menu for opening it in the browser, copying it, and other actions. OSC 8 hyperlinks printed by programs cannot be opened by tapping.
  - Anywhere else moves the focus to the text box under the terminal and opens the keyboard.
- The key bar (arrange it under **Menu → Key bar**):
  - After Ctrl, Alt, or Shift, the next key goes straight to the terminal.
  - Arrow joystick: hold and push to keep sending the arrow you push toward. A quick flick sends it once.
  - The key at the left (the keyboard icon) hides the text box and types straight into the terminal, so Backspace and moving the cursor work in the line being typed. Press it again to go back to the text box.
- Dialogs and action sheets stay within the visible area above the keyboard. Long content scrolls inside them. Android Back dismisses the topmost menu before its parent dialog.

The top-left menu button, or swiping right across the page, opens a drawer with running terminals and **Search everything**, which opens command search. A sideways swipe over a terminal opens it too. Swiping over something that scrolls sideways or over a text field does not, nor does dragging after a long press to select text. Screen-edge gestures remain available for Android Back. Tap outside the drawer, swipe left or use Back to close it.

## SFTP on a phone

The file list gets most of the screen. Its toolbar contains the host picker, Back, current folder, Search, and “…”. Tap the path to edit it; **Back**, **Forward**, **Home** and **Root** appear under it. Open “…” for folder creation, uploads, opening a terminal here and copying the path; it also shows the free space. The sort order and Refresh sit above the list.

Tap a name once to open a folder or preview a file. Long press to select an item, which gives every row a checkbox and reveals the actions. While selection is active, tapping another name adds or removes it from the selection. Directory navigation and remote search show progress and temporarily prevent actions on the old listing.

Transfer Manager stays in a single summary row with counts and progress. Tap it to open the detailed sheet without reducing the file list's height. **Transfer settings** opens **Settings → SFTP**. File properties also expand on demand, leaving more space for previews.

SFTP uses Android's system file picker and Storage Access Framework. Uploads accept several files at once. **Upload folder** sends a folder chosen in the Android folder picker, with its subfolders and files. Counting the selected folder as level 1, the contents of folders deeper than 64 levels are skipped. The transfer queue is limited to 200 entries, including existing transfers and files awaiting addition. Even a selection of 200 files or fewer is refused if the combined total exceeds the limit.

Transfer completion and failure can produce Android notifications. Notifications from programs in a terminal (OSC 9, 99, and 777) and long-running commands finishing also arrive as Android notifications while sshc is closed. External URLs open in the system browser.

## Development APK

The development build installs as **sshc Dev** (`com.github.aida0710.sshc.dev`) alongside the release app. Its Vault and settings use separate app storage; data from the release app is not imported automatically.

## Engine service and backups

The engine runs as a foreground service with a persistent "sshc is running" notification. Tapping **Stop** in the notification, or swiping the app away from recent tasks, ends the engine and every SSH session. Android 15 and later cap how long a data-sync service may run; the engine stops when that cap is reached. The notification permission is requested automatically once, when the first transfer finishes. To allow it later, use **Enable notifications** under **Settings → Notifications**; if Android no longer asks, allow it in Android Settings → Apps → sshc → Notifications.

App data (the vault, keys, settings, and browser registrations) is excluded entirely from Android Auto Backup and device-to-device transfer. To move to a new device, use encrypted Sync or set up the configuration and keys again there.

The sshc screen appears in screenshots and screen recordings. Take care with images that show terminal output or password fields.

## Local shell

The local shell runs in the app's private directory with Android sandbox permissions. It is not a full desktop Linux environment; aliases such as `ll` and tools such as `dir` may not exist.

## Startup failure

The failure screen lists six items: Version, Code, Detail, Android SDK, device, and ABI. **Copy diagnostic details** copies them together and **Try again** restarts the launch. The path of the folder that holds the SSH settings, or the local port result, appears inside Code and Detail when it is relevant. Reports exclude private keys, passwords, tokens, and bucket secrets.
