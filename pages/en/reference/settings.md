---
title: Settings
description: Global settings, presets, and settings for each machine.
---

# Settings

Settings has a separate screen for each owner of settings. The top of the list of settings pages names the owner, with a line under the name.

| Line under the name | Owner |
|---|---|
| **Client** | The machine that shows the screen. While no remote session is chosen, the machine sshc runs on |
| **The remote session's engine** | The host of the chosen remote session |

A machine goes by the name given to it under **Machines**, and a host by its connection name. [While a remote session is chosen](#while-a-remote-session-is-chosen) describes the screens during a remote session.

On a PC, the sidebar shows this list while Settings is open. **Back**, at the top, returns to the screen you were on before you opened Settings. A dot on **Back** means that a session needs you, for example to answer a permission question. With the sidebar hidden, the list stands beside the page.

The list shows the pages under these headings:

| Heading | What it lists |
|---|---|
| **Presets** | The **Preset to edit** box |
| **Screen** | How the screen looks and is used: **Appearance**, **Terminal**, **Keyboard shortcuts**, **Key bar**, and **Notifications** |
| **Engine** | The settings the sshc engine uses: **Sessions**, **SFTP**, and **Vault** |
| **All machines** | Settings that reach every machine that syncs: **General** and **Machines** |

The values on the **Screen** and **Engine** pages are saved in the preset chosen under **Preset to edit**. The parts of **Sessions** and **SFTP** whose heading carries an **All machines** badge reach every machine, whatever the preset. Every setting is stored under `~/.ssh/sshc` and synced to your other machines. **Open connections**, at the end of the list, is not a setting: it closes the open connections.

Menu is divided into bands by owner and lists each page with a line on what it is for. It links directly to the settings pages.

| Band | What it lists |
|---|---|
| The machine's name | **Connection files**, **Keys and hosts**, **Vault**, **Presets**, **Settings**, and **Maintenance** |
| sshc | **Others** and **Preferences** |

**Presets** in Menu lists the **Screen** pages, and **Settings** lists the other settings pages. Connection-specific behavior lives in the connection's **Display & terminal** tab.

The tag beside a page's name says how far its settings reach.

| Tag | Reach |
|---|---|
| **All machines** | Every machine, the same value whatever the preset |
| The preset's name, such as **Preset: Standard**. On a phone, **Each preset** | The machines that use that preset. On a phone, the one chosen in **Preset to edit** below |
| The host's name and its preset's name, such as **bastion's preset: Standard** | The preset the host of the remote session uses |
| **Each machine** | A separate value for each machine (the list in Machines) |
| The name of a machine or a host, such as **bastion only** | The named machine or host only (**Open connections**) |
| **The client only** | Only the machine that shows the screen; not synced |

The switches in a terminal's "…" menu sit under headings with the same tags. A field left empty in a connection's **Display & terminal** tab follows the preset its machine uses.

## While a remote session is chosen

The client's settings and the host's settings are separate screens. Choose which to open from the bands in Menu.

| Band in Menu | What it lists |
|---|---|
| The host | **Connection files**, **Keys and hosts**, **Vault**, **Settings**, and **Maintenance** |
| The client | **Presets** and **Settings** |
| sshc | **Others** and **Preferences** |

The list of settings pages depends on the owner.

| Owner | Headings in the list |
|---|---|
| The client | **Presets**, **Screen**, **Engine**, and **All machines** |
| The host | **Engine** and **All machines**, then **Open connections** |

- How the screen looks and is used comes from the client's presets. The host's list has no **Screen** pages.
- The host's list has no **Preset to edit** box. The host's **Engine** pages edit the preset the host uses.
- The values on the client's **Sessions**, **SFTP**, and **Vault** pages do not apply to sessions on the remote session's machine. A notice at the top of the page says so, with a button that opens the same page of the host, such as **Open Sessions of bastion**.
- **Display language** is on the client's **General** page and not on the host's.

## Saving settings

Changing a setting brings up a bar at the bottom of the screen with **Discard changes** and **Save**. A change applies only once it is saved. Enter in a one-line field saves as well. A value that cannot be used is explained under its field, and nothing can be saved until it is put right.

Going to another page or another preset with unsaved changes asks whether to discard them. Editing a connection, a group, a VPN profile, a snippet, the SSH config, a Vault entry or the Sync exclusions is saved from the same bar.

These act at once, without the bar:

- Making, renaming and deleting presets, and **Use on this screen**
- Duplicating, renaming and deleting key bindings and key orders
- Renaming a machine, changing where its logs are kept, and **Remove from the list**
- Adding, renaming and deleting background images, allowing notifications, and changing the master password

## Presets

To use different values on different machines, such as a larger font on a phone than on a PC, make a preset. A preset holds the appearance, the terminal settings, the SFTP transfer settings, the shortcuts, the notification sound, the Vault auto-lock, keeping the screen on, and touch handling. The navigation and connection-list widths, the Home view and the SFTP split are not part of a preset; each browser remembers its own.

- **Standard** is there from the start. A machine that has not chosen a preset uses Standard.
- The preset the screen reads is marked **In use on this screen**. With another preset open, press **Use on this screen** to have the machine sshc runs on use the open preset. Choose the preset another machine uses under **Machines**.
- While a remote session is chosen, the two carry the connection name: **In use on the screen of bastion** and **Use on the screen of bastion**. Pressing the button changes which of the client's presets draws that host's screen. It does not change the preset the client or the host uses.
- **New preset** under "…" copies the values of the preset that is open. **Rename** and **Delete** do not apply to Standard. A machine that used a deleted preset goes back to Standard. Up to 16 presets, Standard included, can be made.
- A change to a preset takes effect on the machines that use it once the change reaches them through Sync.

A phone does not show the list. The owner is named at the top of the page, and the preset is chosen at the top of each **Screen** and **Engine** page.

## General

Settings that are the same on every machine and every preset.

- **Display language**: **Follow the browser**, English, or 日本語. Preferences in Menu switches it as well
- Background images: **Library capacity** (1 to 1024 MiB, 16 MiB by default)

The session and transfer settings that are the same on every machine are at the bottom of their own pages.

- **Sessions**: **Reconnect after a dropped connection**, **Connection log**, OSC 52 (allow writing to the clipboard), **Save a log of each session to a file** and **Connections not logged** ([Session logs](/en/features/terminal#session-logs))
- **SFTP**: how long **Finished transfers** stay in the list, whether to **Resume automatically** **When the connection drops**, and the **Reconnect limit**

## Machines

Lists the machines that sync, the client first. A machine joins the list when this version of the sshc engine first starts on it.

- **Preset**: the preset the machine uses. A change takes effect on that machine once it reaches it through Sync.
- **Port**: the port that machine's sshc engine listens on, from its next start.
- **Last start**: when the sshc engine last started on that machine.
- "…": **Rename**, **Change where logs are kept…** and **Remove from the list**. **Change where logs are kept…** changes the folder the machine keeps its [session logs](/en/features/terminal#session-logs) in; leaving it empty goes back to the usual place for its OS. A machine no longer in use can be removed; the client cannot. A removed machine comes back the next time sshc runs on it.

Desktop uses a device-local stable port so bookmarks and the installed web app keep the same URL. With **Port** left empty, it first tries `127.0.0.1:54447`, then stores an available fallback for that machine if that port is already in use. You may change the port, but must enrol the browser again at the new origin. The Android app's port cannot be changed: the app keeps its saved data per port, so another port would lose the browser's enrolment.

## Keyboard shortcuts

Open **Menu → Keyboard shortcuts** to assign command search, terminal search, copy/paste, previous/next prompt, text size (larger, smaller, reset), quick commands, new session, close session, reopen closed session, previous/next connection, back and forward in session history, next waiting session, previous/next pane of a split, splitting right or below, showing or hiding the navigation, Home, SFTP, and switching the remote session (previous/next and by number). Click a binding and press a chord with Ctrl, Alt or Win (⌘ on a Mac), or a function key. Escape cancels; Tab moves to the next control.

A key that another action already has is not accepted: the name of that action appears under the field you pressed it in. Press another key, or press **Clear** on that action first. **Clear** also leaves an action without a key.

| Action | Default keys |
|---|---|
| Next session (one down in the sidebar), previous session (one up) | Alt+Shift+Down, Alt+Shift+Up |
| Back and forward in session history (also Control+Command+Left / Right on a Mac) | Ctrl+Alt+Left / Right, Alt+[ / Alt+] |
| Next waiting session | Alt+Shift+Home |
| Previous/next remote session | Alt+Shift+PageDown / Alt+Shift+PageUp |
| Remote session 1 to 9 (Command on a Mac) | Ctrl+1 to Ctrl+9 |
| Text size (Command on a Mac) | Ctrl+= (also Ctrl+; on a JIS keyboard) for larger, Ctrl+- for smaller and Ctrl+0 to go back to the settings' size |
| Moving to the previous/next prompt | Ctrl+Shift+Up / Down (Command+Up / Down on a Mac) |
| New session, close session, reopen closed session, the panes, splitting, quick commands and showing or hiding the navigation | None |

Some actions have no default keys because the ones other terminals use (Ctrl+Shift+T, Ctrl+Shift+W, Alt with the arrows) are taken first by the browser or by the program in the terminal.

- Text size, like a pinch, changes only that terminal and is not saved automatically. To save it, press **Make default** beside the size shown at the terminal's top right ([Text size](/en/features/terminal#text-size)).
- Closing a session asks first only when work is going on in it, as its × does ([Closing a session](/en/features/terminal#closing-a-session)).
- The next and previous session are the ones just below and just above in the sidebar as it is shown. On the last and the first session, the keys do nothing. Sessions in folded workspaces are passed over.
- Alt+Shift+Up / Down for the next and previous session, and Ctrl+Alt+Left / Right (and Control+Command+Left / Right on a Mac) for session history, do not reach the program in the terminal. If you use a program that needs them, such as Emacs, clear them under **Keyboard shortcuts**. When your Linux desktop switches workspaces with Ctrl+Alt and the arrows, and for Ctrl+Win with Left / Right on Windows (switching virtual desktops), the OS takes them first; use Alt+[ / ] there.
- Back and forward in session history move to the sessions you were viewing, across workspaces and remote sessions. Closed sessions are skipped, and the sidebar scrolls to the row of the session you land on. The history belongs to the browser tab and is separate from the browser's and Android's Back. Command search lists both too.
- The next waiting session is one whose program waits for a permission, an answer or a sign-in. Each press goes to the next one in the order of **Waiting** in the sidebar's [list by status](/en/terminal/notifications#group-by-status), and from the last back to the first. For a session on an sshc engine that is not chosen, sshc switches to that engine. When nothing is waiting, sshc says so at the bottom of the screen. On a Mac keyboard without a Home key, fn+Left is Home. Command search lists it too.
- A remote session's number is its place in the **Remote session** list; the first is localhost. While there is no remote session with a number, its key goes to the program in the terminal, where Ctrl+3 to Ctrl+8 are control characters such as Escape.
- When the shell marks its prompts through OSC 133 (shell integration), the prompt keys pass over long output to the prompt's line. On mobile, choose it from the terminal's **…** menu.
- Copy, paste, terminal search, the prompt keys, text size and quick commands apply inside the terminal. Paste retains its normal confirmation and editing flow.

The **Key bindings** selector switches between named sets of bindings. The "…" beside it saves a copy, renames or deletes a set, or goes **Back to the default bindings**.

- Key bindings are synced and shared by every machine; each settings preset chooses the ones it uses.
- Editing the default bindings creates key bindings of your own.
- When an sshc update adds actions to assign, the key bindings you made keep working; the new actions come in without keys, to assign if you use them.
- Deleting the selected key bindings restores the default bindings.
- Reload after a concurrent edit conflict.

Hiding the navigation on a PC leaves only a narrow column with **Show the navigation**; each browser remembers whether it is hidden. Browser or OS shortcuts may take priority. Native browser paste remains available.

Paste defaults to Ctrl+V (⌘V on Mac); Ctrl+Shift+V also remains available.

## Key bar

Open **Menu → Key bar** to arrange the key bar shown under the terminal on a phone.

- Tap a key under **Key order** to select it, then move it with **Earlier** and **Later**, put it behind 「…」 with **Behind 「…」**, bring it back with **Always shown**, or take it off with **Remove**.
- Tapping a key under **Keys to place** puts it after the selected key (at the end of the row always shown when none is selected).

The keys on offer are the input switch (the keyboard icon), Ctrl, Alt, Shift, Esc, Tab, Enter; Backspace, Del, Ins, the arrows, the arrow joystick, Home, End, PgUp, PgDn; ^C, ^D, ^Z, ^L, ^R, ^A, ^E; F1 to F12; and symbols.

**Joystick** sets how the arrow joystick repeats while you keep pushing it. Each settings preset keeps its own.

| Setting | Default | Range |
| --- | --- | --- |
| Repeat delay | 400 ms | 150 to 1000 ms |
| Up and down speed | 8 per second | 2 to 30 per second |
| Left and right speed | 20 per second | 2 to 30 per second |

**Keyboard** chooses when the phone's keyboard opens. Both are off by default, and each settings preset keeps its own. See [The mobile keyboard](/en/features/terminal#the-mobile-keyboard) for what they do.

- Reopen the keyboard when you come back to the app
- Don't open the keyboard when you tap the terminal

**Make a key** makes a key that sends a fixed text or command in one tap. Give the text to show on the key (up to 8 characters) and what it sends; **Press Enter after sending** runs the command at once. The text is sent as if typed, with a line break sent as Enter. Control characters other than tabs and line breaks cannot be sent. Select a key you made and use **Edit** to change it.

The **Key order** selector switches between named orders. The "…" beside it saves a copy, renames or deletes an order, or goes **Back to the default order**. Key orders are synced and shared by every machine; each settings preset chooses the one it uses. Changing the default order creates an order of your own. Update every synced machine before using your own orders: an older sshc that saves the settings again drops them.

## Appearance

**Settings → Appearance** sets the theme, the interface font, the accent colour, the remote session frame colour, and the SFTP thumbnails for the whole app in the preset being edited:

- Theme: match the system, light, white blue, white purple, dark, dark blue, or dark purple. Light and dark use greys without a tint; white blue and dark blue tint them blue, and white purple tints them purple. With the lavender accent, white purple uses a slightly deeper purple. Dark purple uses a lighter untinted grey and, with the lavender accent, a purple of its own, which also colours the terminal selection and cursor
- Interface font: system font, BIZ UDPGothic, Noto Sans JP, or LINE Seed JP. Every font but the system one is downloaded before you use it ([Downloading fonts](#downloading-fonts)). The terminal font does not change with it
- Accent colour: lavender, blue, sky, teal, pink, fuchsia, slate, mono, or custom. It marks the current item, buttons, and the focused terminal pane. Custom takes one colour of your own from the colour picker or as a code (#rrggbb), used in both the light and the dark theme. A colour that is hard to tell from the background of the theme on screen brings up a notice.
- Remote session frame colour: accent colour or custom. The colour of the frame and its tag around the screen while a remote session is chosen. A remote session whose connection has a colour uses that colour instead ([Remote session](/en/features/remote-session))
- Thumbnails: **Show thumbnails of images**. Whether image rows in SFTP lists carry a thumbnail ([Thumbnails and the grid](/en/features/sftp#thumbnails-and-the-grid))

Each settings page lists the other settings pages on its left, so you can move between them.

The animation of panels opening and closing and of screens changing follows the reduce-motion setting of the OS.

The theme, the accent colour, and the remote session frame colour are preset settings and sync to your other machines. The browser also keeps a copy of the theme, so the first screen is drawn in it the next time sshc opens. Amber, green, and red are not among the offered colours because they already mean an unread notification, connected, and an error.

**General**, or Preferences in Menu, switches the display language (Japanese or English).

Configure the terminal color scheme, font, background, and tint under **Settings → Terminal**.

**Program background** (Off, Automatic or Always; Automatic by default) uses the colour a program such as Vim paints for the terminal's padding too. Automatic uses it only when a full-screen program paints the screen or a program sets the background colour. Always also uses it outside full-screen programs, whenever the whole screen is painted one colour. **Colour the header too (PC)** gives the terminal's header on a PC the same colour (on by default).

The font is chosen from cards, each with a sample. The device's monospace font, JetBrains Mono and “JetBrains Mono + BIZ UDGothic” are ready to use. Fira Code, Source Code Pro, IBM Plex Mono, Cascadia Code and M PLUS 1 Code are [downloaded](#downloading-fonts) before you use them.

JetBrains Mono and BIZ UDGothic ship with the application. “JetBrains Mono + BIZ UDGothic” draws Latin letters and symbols with JetBrains Mono and Japanese with BIZ UDGothic, a font made for reading Japanese. BIZ UDGothic has no italic design, so the browser slants Japanese letters for italic text.

### Downloading fonts

**Download** on a card gets the font from GitHub (google/fonts). The card shows its size. Once it has arrived, press the card to choose it. Nothing is downloaded until you press the button.

Downloaded fonts are kept in `~/.ssh/sshc/fonts` on the machine whose screen you are looking at, and are not synced. When a font chosen on another machine is not on this one, the system font is drawn; press **Download** here too to use it. **Remove** on a card deletes the font from this machine. If it is the font you have chosen, the choice stays and the system font is drawn until you press **Download** again.

Theme and language controls are also available on vault create and unlock screens.

## Vault

**Settings → Vault** sets the Vault auto-lock and the master password. The auto-lock time is a preset setting. The master password belongs to each machine's Vault and is not synced.

### Auto-lock

By default, the Vault locks 12 hours after you last used sshc. Select a value from 1 to 999 and either minutes or hours.

The timer starts over when you:

- type, click, tap or scroll in the sshc screen, including typing in the terminal
- read or write a secret in the Vault, for example with an `sshc` command

Leaving the screen open, moving the pointer, terminal output, automatic refreshes and automatic sync do not extend the timer. On some operating systems, time the machine spends asleep is not counted. Using a remote session restarts the timer of both the client's Vault and the host's Vault.

With **Do not auto-lock**, the Vault stays unlocked until you lock it manually or restart sshc. Use this option only on a device you control.

A passwordless Vault is neither auto-locked nor lockable by hand: it opens when sshc starts and this setting has no effect. The current-password field is hidden when changing protection; adding a password restores auto-lock, that field, and the lock controls.

### Changing the master password

Changing the master password signs out every browser except the one that changed it. Both the session and the registration are removed, so opening sshc in another browser then needs the URL from `sshc` (or `sshc open`). The input and output of the terminals those browsers had open is cut; the terminal sessions keep running.

A change made with `sshc vault change-password`, or made to a remote engine from the remote session screen, signs out every browser of that engine. Running `sshc` commands and remote sessions opened from other machines continue.

## Terminal

**Settings → Terminal** holds the terminal's display and behaviour settings of the preset being edited. On a phone every group is shown as its own section.

| Tab | Contents |
|---|---|
| **Display** | Font size, color scheme, font, background and background image fit, selection colors, padding, opacity of panes without focus |
| **Text and cursor** | Font weight, the color of bold text, minimum contrast ratio, line height, letter spacing, cursor shape and color |
| **Behaviour** | Clipboard, keyboard and mouse, touch input and its link underlines, limits |
| **Claude Code chat** | The Claude Code view, whether Enter sends on a PC, whether scrolling back loads earlier messages, and the chat's background image, background color, font size, width, font family, and spacing |

**Touch input** under **Behaviour** says whether you work with a mouse or by touch. It is detected by default; fix it when the detection is wrong. Besides how a terminal selects text and opens links, it decides how the sidebar and the SFTP tabs offer their menus:

| Input | Session rows, split view rows and SFTP tabs |
|---|---|
| Mouse, on a desktop-sized screen | No **…**; right-clicking opens the menu. Session rows show **Duplicate**, and split view rows **Dissolve**. The sidebar menus leave out what dragging does (moving, reordering and splitting) |
| Touch | Tapping a row or selecting a tab shows its **…**, and the menu has every action |

A phone screen always shows the **…** and every action, whatever this is set to ([Workspaces](/en/features/workspace)).

The starting directory, the default local shell, the session limit and the replay buffer are under **Sessions**. Reconnecting, the connection log, OSC 52 and session logs are at the bottom of the same page and are the same on every machine.

- Browser scrollback from 1,000 to 100,000 lines, with a default of 5,000
- Terminals kept hidden from 1 to 99, with a default of 3. Terminals shown recently stay hidden when they leave the screen, so their whole scrollback is there when you go back. Each keeps its scrollback in the browser's memory (a few MB for 5,000 lines)
- Font size, color scheme, font, background, tint, and background color (one color used in place of the color scheme's background, chosen with the color picker or a `#rrggbb` code)
- Color scheme with a light theme: use the same color scheme, follow the theme, or one of the color schemes, with a default of the same color scheme. It is used while the app's theme is light, when a color scheme is chosen
- The color scheme is chosen from cards, each with a small sample drawn in its colors. Under the chosen scheme are its colors and a large sample. The sample shows the colors before they are saved; terminals take them once they are saved
- Your colour schemes: **New colour scheme** makes one from the colors of the scheme chosen now, and lets you change its name and its background, text, cursor, selection and 16 ANSI colors. A changed color shows in the sample at once. A bundled scheme cannot be changed, but **Duplicate** makes your own from it
- Importing a color scheme file: **Import from a file** reads a Windows Terminal color scheme JSON (the first scheme of a `settings.json`), an iTerm2 `.itermcolors`, or a Ghostty or kitty theme file. A color scheme you made is chosen like a bundled one, for the color scheme, the light theme's color scheme and a connection's color scheme. You can make up to 32, and they sync to every machine. In a remote session, the screen uses the color schemes of the machine showing it
- Besides the bundled fonts, **By name** takes the name of a font installed on the computer. Separate names with commas to draw characters the first font lacks with the next. Names may hold letters, digits, spaces, `_`, `.` and `-`
- Background image fit (cover, fit whole image, stretch, original size or tile, cover by default) and position (center, top left, top and the other six, center by default). It also applies to a background image chosen for a connection
- Selection background and text colors (by default the background is the color scheme's and the text keeps its own color)
- Padding around the text from 4 to 32px, with a default of 8px
- Opacity of panes without focus: do not fade, 85%, 70%, 55% or 40%, with a default of do not fade. In a split, panes you are not typing in are drawn fainter
- Line height from 1× to 2× (1× by default) and letter spacing from 0 to 4px (0px by default)
- Font weight of normal and bold text, from 100 to 900, with defaults of 400 and 700
- Whether bold text is drawn in bright colors (on by default)
- Minimum contrast ratio: do not adjust, 3:1, 4.5:1 or 7:1, with a default of do not adjust. Text that does not stand out enough from its background has its color adjusted
- Cursor shape (block, bar or underline, block by default) and blinking (on by default), bar width from 1 to 8px with a default of 1px, the cursor without focus (outline, block, bar, underline or hidden, outline by default), and cursor color (the color scheme's by default). The cursor does not blink while the OS asks for reduced motion
- The Claude Code view, and the chat's background image (the terminal's image when none is chosen), background color, font size, width, font family, and spacing ([the Claude Code chat](/en/features/terminal#showing-claude-code-as-a-chat))
- Copy on select and right-click paste
- JIS yen-key to backslash behavior
- Whether Enter sends from the phone's text box (it starts a new line by default)
- Whether to use font ligatures (off by default)
- Whether input scrolls to the bottom (on by default)
- Whether Alt+click moves the prompt's cursor to where you click (on by default)
- Whether the macOS Option key is sent as Meta (off by default). When on, Option no longer types symbols
- The characters that separate words for a double click (spaces, brackets and quotes by default)
- Mouse wheel scroll speed from 0.5× to 5×, with a default of 1×
- The terminal name told to programs (sshc by default): Ghostty, kitty or iTerm2 (see [Name told to programs](/en/features/terminal#name-told-to-programs))
- Whether to show the scrollbar (on by default). When off, the command and search marks on the scrollbar are hidden too
- Whether the wheel scrolls smoothly (off by default). It moves at once while the OS asks for reduced motion
- Whether to show the VT320 status line a program shows (on by default; when off, what is written to it stays off the screen as well)
- With shell integration (OSC 133): command marks, the command kept above its output, and command marks on the scrollbar (all on by default)

Encoding may be overridden per connection. OSC 8 and Kitty keyboard behavior are protocol-driven.

Rendering uses WebGL by default and automatically falls back to the DOM renderer when WebGL is unavailable or a background image is active. If a GPU or browser duplicates characters or leaves visual traces, turn off **Use WebGL rendering** to always use DOM rendering.

Turn on **Use font ligatures** to draw `->`, `!=`, `===` and the like as single symbols (off by default). It works with fonts that have these ligatures, such as JetBrains Mono, Fira Code and Cascadia Code. A ligature takes as many cells as the characters it replaces, so the cursor and selections stay where they were; where the cursor or a selection edge falls inside one, it is drawn a character at a time.

Select **Change** to open the searchable background image library. The normal settings page shows only the selected image; rename and delete actions live under each image's `…` menu. sshc stores the uploaded bytes unchanged and does not compress or convert the image.

The library capacity is set under **General** (16 MiB by default, 1 to 1024 MiB). Lowering it never removes or recompresses existing images. Large or numerous images increase local storage, encrypted-sync transfer, and memory use.

When an image is renamed, its extension follows the detected format and preset and per-connection references are updated in the same operation. An existing image is never overwritten. Deleting an image clears references to it in the same transaction.

## Sessions

**Settings → Sessions** holds the session settings the sshc engine uses. The values are saved in the preset being edited.

| Section | Contents |
|---|---|
| **Startup** | **Starting directory** and **Default local shell** |
| **Connection** | **Limits**, **Time to undo**, **Session name** and **Resume Claude Code in its conversation when reopening sessions** |

- Maximum concurrent sessions from 1 to 200, with a default of 50
- Engine replay buffer from 16 KiB to 4 MiB, with a default of 256 KiB
- Time to undo closing a session or a deletion: off, 10 seconds, 1, 2 or 5 minutes, with a default of 30 seconds ([Closing a session](/en/features/terminal#closing-a-session), [Undo a deletion](/en/connections/manage#undo-a-deletion))
- How sessions are named, with **Program and folder (vim ~/src)** by default (see [Titles and notifications](/en/terminal/notifications#program-and-folder))
- Whether the question to reopen sessions after the sshc engine restarts lets you resume Claude Code in its conversation (on by default; see [Resume Claude Code in its conversation](/en/features/terminal#resume-claude-code-in-its-conversation))

The engine replay buffer retains bytes in memory so it can replay output when a browser reconnects. Browser scrollback is the separate number of display lines retained by xterm. Neither setting writes terminal output to disk. When output keeps coming faster than the browser can draw it and the browser falls further behind than the replay buffer holds, the part no longer in the buffer is skipped and the terminal says so.

When a terminal needs output older than the replay buffer holds (one rebuilt after more than the kept hidden terminals were shown, or a new tab), the engine first shows the screen it keeps and then replays what the buffer holds. A program that draws its screen once and then rewrites only what changes, such as Claude Code, is shown with what it drew earlier. Lines from before the replay buffer cannot be scrolled back to.

## SFTP

**Settings → SFTP** holds the SFTP transfer settings of the preset being edited: the speed limit, concurrency, split transfers, and transfer exclusions. **Transfer settings** in the SFTP Transfer Manager opens the same page. On the machines that use the preset, browser and CLI transfers share them. Clearing finished transfers and resuming after a lost connection are at the bottom of the same page and are the same on every machine. See [Transfer Manager](/en/sftp/transfers) for details.

Whether image rows carry a thumbnail is under **Appearance**.

## Local shell and notifications

Choose a default shell profile and start directory under **Startup** in **Settings → Sessions**; both are preset settings. Detected choices include PowerShell variants on Windows and available zsh, fish, bash, and similar shells on Unix systems. **Open Terminal here** from a local SFTP folder uses that default profile with the displayed folder as its start directory. **New session** lists one local shell: it opens the shell chosen here, in the start directory configured here, or the system login shell when no shell is chosen.

Browser notification permission is requested only after an explicit click. Configure, in the preset being edited, the sound and volume used when a terminal program sends a notification through OSC 9/99/777, and test delivery. See [Titles and notifications](/en/terminal/notifications) for details.

## Where settings are stored

Settings are stored under `~/.ssh/sshc` and are included in backups and Sync.

- The global settings and the presets: the sshc metadata (`metadata.json`), together with connection-specific settings
- Each machine's settings (name, preset in use, port): `~/.ssh/sshc/machines/<machine ID>.json`
- Each machine's screen state (the engine chosen for remote sessions, SFTP tabs and split, the Transfer Manager view, folded workspaces and whether hidden workspaces are shown, and whether transfer processing is stopped): `~/.ssh/sshc/machines/<machine ID>.state.json`

Only `~/.ssh/sshc/machine-id`, which tells the machines apart, is not synced. The browser keeps a copy of the theme and the display language (so the first screen is drawn in them the next time sshc opens), the browser registration, and whether it has shown the result of an update, and nothing else.

The browser registration token is not stored in `~/.ssh` or sync snapshots; the engine keeps only its verification hash, the issue and last-use times, and the engine port. Vault secrets and sync credentials are never written to plaintext settings.

| What | Limit |
|---|---|
| Registration token | Replaced every time the browser re-enters after an engine restart, and expires 30 days after its last use |
| Registered browsers | At most 16. When the limit is reached, the registration unused for the longest is dropped first |
| Browser session | Ends after 12 hours without use or 7 days after it was issued, but a browser with a valid registration re-enters by itself |

A changed engine port or a presentation of a superseded token revokes the registration, and `sshc` (or `sshc open`) issues a fresh URL to register again. If the browser crashed before it saved a new token, the previous token still signs it in.

"Sign out of this browser" under Menu → Preferences removes both the session and the registration (while the vault is locked, the same button on the lock screen signs out without the master password). Signing out also cuts the input and output of the terminals that browser had open.

"Sign out other browsers" in the same place keeps only the browser you use it from and removes the session and registration of every other browser. Use it when a browser you do not recognise may be signed in. It is not available while the vault is locked. Opening sshc again then needs the URL from `sshc` (or `sshc open`).
