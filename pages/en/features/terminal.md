---
title: Terminal
description: Open SSH and local shells with search, reconnect, encodings, and port forwarding.
---

# Terminal

Open SSH and local shells in the same interface, with search, Quick Commands, and port forwarding. Use [Split view](./split-view) to operate several sessions side by side.

![A local shell open in a named workspace](/images/terminal-desktop.png)

## When no session is open

While no session is open, Home is shown in place of the terminal: after the last session is closed, when Terminal is chosen in a phone's bottom bar, and when the [remote session](./remote-session) changes to an sshc engine with no session. While a remote session is being connected to, and when it refuses, the terminal says so.

The foot of Home shows the machine of the sshc engine new shells open on in one line: its name, operating system, CPU use, memory, and uptime. With a remote session chosen, it is that sshc engine's. Values the operating system does not give are left out (macOS gives neither the CPU use nor the memory in use; FreeBSD and OpenBSD do not give the memory in use).

## How data travels

The sshc engine runs the shell. The browser receives the output over a WebSocket, draws it, and sends your input. When the browser's connection drops, the session keeps running in the engine.

```mermaid
flowchart TD
  browser["Browser"] <-- WebSocket --> engine["sshc engine"]
  engine <-- SSH --> host["Shell on the host"]
  engine <--> local["Local shell"]
```

### When the browser reconnects

On reconnect, sshc replays only bytes after the browser's last rendered position.

```mermaid
sequenceDiagram
  participant B as Browser
  participant E as sshc engine
  B->>E: Last rendered position
  E->>B: Output after it
  B->>E: Input
  E->>B: New output
```

- Existing output is not duplicated, and older scrollback retained only by the browser is not cleared.
- If a long disconnect let required output fall out of the engine buffer, the terminal continues from the output still in the buffer. The missing part does not come back to the scrollback.
- Both buffers stay in memory and are not written to the vault, backups, or sync snapshots. Terminal output reaches a file only when **Save a log of each session to a file** is on ([Session logs](#session-logs)).

## See connection progress

sshc shows each stage of an SSH connection. It does not blindly retry host-key or authentication failures that need a decision.

```mermaid
flowchart TD
  resolve["Name resolution"] --> jump["Jump hosts"]
  jump --> hostKey["Host-key check"]
  hostKey --> auth["Authentication"]
  auth --> shell["Shell startup"]
  shell --> lost["Disconnect or exit"]
  lost -- Connection problem --> resolve
  hostKey -. Needs a decision .-> stop["No automatic retry"]
  auth -. Failure .-> stop
```

### Typing secrets

When SSH needs an unsaved password, key passphrase, or hidden keyboard-interactive answer, each typed character appears as `*` instead of the value. Backspace and `Ctrl+U` update the mask without leaving the plaintext in scrollback.

### Connection log

**Settings → Sessions → Connection log** shows diagnostics for newly opened connections at the depth of OpenSSH's `-v`, `-vv` and `-vvv`. Each line carries the depth that produced it, such as `[sshc][debug1]`.

- **Basic details (-v)**: the target, each hop as it connects and the session start
- **Keys, hops and timings (-vv)**: **Basic details (-v)**, plus:
  - The candidate authentication methods and why one is skipped
  - Each key's type, SHA256 fingerprint and how it was unlocked (no passphrase, saved or typed), and keys that could not be read
  - The server host key fingerprint and which known_hosts line matched (or which lines hold a different key)
  - The server's SSH version
  - Where the password came from, and which method and which key authenticated
  - The terminal request (columns × rows), and the names of environment variables sent and refused
  - The keepalive interval and count, and settings that are read but not applied
- **Everything (-vvv)**: **Keys, hops and timings (-vv)**, plus:
  - The host key algorithms, key exchanges, ciphers and MACs that sshc offers to the server
  - The TCP local and remote addresses
  - The agent keys by fingerprint
  - Each keyboard-interactive question
  - Each keepalive sent and how long the reply took (also shown in the middle of a session)

Even at **None**, sshc shows these two, as OpenSSH does. For a host with `LogLevel ERROR`, `FATAL` or `QUIET` in `~/.ssh/config`, they appear only at **Basic details (-v)** and above.

- The server banner, the text a server sends before you sign in
- That a host key missing from known_hosts was saved without asking, for a host whose `StrictHostKeyChecking` is `accept-new` or `no`

Messages a server sends during keyboard-interactive sign-in without a question, such as why it refused you (a locked account, for example), appear at every setting, whatever `LogLevel` says.

Up to **Keys, hops and timings (-vv)**, the log appears only while connecting and when the session ends. **Everything (-vvv)** also logs each keepalive in the middle of a session, as OpenSSH's `-vvv` does. Those lines interrupt the command you are typing and garble full-screen programs such as htop and vim. To avoid this, choose **Keys, hops and timings (-vv)** or lower and reconnect.

When sshc disconnects because keepalives went unanswered, **Keys, hops and timings (-vv)** and above list each unanswered keepalive after the disconnect.

Passwords, passphrases, TOTP codes, setup keys and environment variable values are never logged. `sshc ssh <alias> --non-interactive` uses the same setting.

### Disconnects and reconnects

sshc checks every 30 seconds that the host still answers, and treats three checks in a row without an answer as a disconnect. A late answer does not cause a disconnect while other data is still arriving. `ServerAliveInterval` and `ServerAliveCountMax` in `~/.ssh/config` change the interval and the count. `ServerAliveInterval 0` turns the check off for that host.

A dropped SSH session retries automatically with a growing delay. While it reconnects, the terminal shows its last screen dimmed with a "Reconnecting" notice at the bottom.

After reconnecting gives up, and after a session ends, the terminal stays dimmed. The notice at the bottom stays until you press **Reconnect** or **Close**. While it is dimmed you can still scroll through the output and select and copy text.

| State | Notice at the bottom |
| --- | --- |
| Reconnecting gave up or was stopped, or the host disconnected | "Disconnected" with the reason, **Reconnect** and **Close** |
| The connection could not be made (also when reconnecting stopped for a changed host key and the like) | "Could not connect" with the reason, **Reconnect** and **Close**, or, when the host key changed, a card that compares the two keys; after you close it, open it with **Review key** |
| The shell ended, for example with `exit` | "Session ended", **Reconnect** (SSH only) and **Close** |

| Action | Result |
| --- | --- |
| **Stop** in the notice at the bottom of the terminal, while it waits | Abandons the loop. The session stays listed as exited so you can reconnect by hand or close it |
| Reconnect an exited SSH session | Reconnects in the same pane while retaining its scrollback |
| Enter in a session that ended because of its connection | Reconnects. Other keys are dropped |
| The send button on a phone | Reconnects and keeps what you typed in the text box |
| Close an SSH or local shell explicitly | Removes it from the list, and stops it once the time to undo the close has passed ([Closing a session](#closing-a-session)) |

While there is no network, reconnecting waits without using up an attempt and tries as soon as the network is back.

| Where | How it learns about the network |
| --- | --- |
| The Android app | From the system |
| A desktop | Looks for failures such as `network is unreachable` and tries again every five seconds |

On Android, when Wi-Fi and mobile data switch, sshc checks that each connection still answers and reconnects after ten seconds of silence. That reconnect tries at once and does not add to the reconnect attempts so far.

A reconnect or reopening that starts a new shell has lost the programs of the previous one. If Claude Code was running there, the terminal and a notice suggest the command that continues it, and a button in the notice runs it. When the working directory is known, the command moves there first.

| What the sshc engine knows | Suggested command |
| --- | --- |
| The conversation ID | `claude --resume <conversation ID>`, with the startup flags that are passed again ([table below](#resume-claude-code-in-its-conversation)) |
| Nothing | `claude --continue` (the last conversation in that folder) |

### Open in tmux

To return to the same screen after a disconnect, select **Open in tmux** under **Display & terminal** in Connections. sshc then starts `tmux new -A -s sshc-<alias>` instead of a shell.

- Reconnecting or reopening returns to the same tmux session. Returning types neither a startup snippet nor a change of directory into it.
- A second session to the same connection uses `sshc-<alias>-2`.
- If the server has no tmux, the terminal says so and opens a normal shell.
- Closing the sshc session leaves the tmux session on the server, and the next one returns to it. Run `exit` inside tmux to end it.
- The setting is not written to `~/.ssh/config`, so `ssh` and `scp` are not affected, and a `RemoteCommand` in the Host block takes precedence.
- The status of programs inside tmux (OSC 7501) does not reach the sidebar, except that a Claude Code question visible on screen is shown ([Titles and notifications](/en/terminal/notifications#claude-code-s-permission-prompts-and-questions)).
- `sshc ssh` does not use tmux.

## Closing a session

Close a session from the × on its row in the sidebar, the **Close session** shortcut, or command search.

| The session | On closing |
| --- | --- |
| It is running | Asks first. When a program is working, waiting, or has just finished, the question names the program and what it is doing. It also says when there is an unread notification |
| It has ended | Closes without asking |

- Hold Shift while pressing × to close a running session without asking.
- Once a session is closed, asked about or not, a notice with **Undo** is shown (at the bottom of the screen on a PC, at the top on a phone).
- Sessions closed one after another each get their own notice, so an earlier one can still be brought back from its notice.
- The closed row and terminal disappear at once.
- **Undo** brings the same session back with the same scrollback and the text you had not sent from the chat or the phone's text box. A session that was in a split goes back to its place.
- The time to undo is 30 seconds by default. Choose off or 10 seconds to 5 minutes under **Settings → Sessions → Time to undo**, the same setting as for [undoing a deletion](/en/connections/manage#undo-a-deletion). Until then the sshc engine keeps the processes running, and stops them once the time has passed. When the sshc engine stops, it stops them without waiting.
- The notice stays for the time to undo. After it is dismissed with ×, within the time to undo, **Reopen closed session** in command search and its shortcut bring the session back.
- With the time to undo off, closed sessions stop at once and no notice is shown.
- A session cannot come back while the session limit is reached. The notice stays for the time to undo, so close another session and press **Undo** again.
- **Close all** under **Open connections** shows the sessions it closed in one notice, whose **Undo** brings them all back. Port forwards and SSH agent forwarding keep running until the time to undo has passed. To stop them at once, turn the time to undo off.
- `sshc terminal close` stops a session at once, without an undo.

## Reopen sessions after a stop

When the sshc engine stops (an update, a restart of the computer, a manual stop), it records the connection, workspace, working folder and terminal size (rows and columns) of each open session only on the machine the engine runs on.

```mermaid
flowchart TD
  stop["The engine stops"] --> record["Record connections<br/>and working folders"]
  record --> unlock["Next start,<br/>Vault unlocked"]
  unlock --> ask{"Ask whether to reopen"}
  ask -- Reopen --> reopen["Open in the same order"]
  ask -- "Don't reopen" --> forget["Delete the record"]
  ask -- "Engine stops first" --> unlock
```

After the next start, once the Vault is unlocked, sshc asks whether to reopen them. As in session names, the working folders in the list start with `~` under the home folder (`~/src/api`).

- **Reopen** opens them again in the same order, each in its working folder when that is known. Sessions that ran Claude Code resume its conversation if you choose to ([below](#resume-claude-code-in-its-conversation)).
- **Don't reopen** deletes the record, and sshc does not ask again.
- If the engine stops before you answer, it asks again on the next start.

A [remote session](./remote-session) works the same way: after the engine on the host restarts, sshc asks the first time you choose that engine with its Vault unlocked.

### Resume Claude Code in its conversation

When Claude Code was in front in a session before the engine stopped, the list in the question shows a Claude Code badge beside its name, and you can choose **Also resume Claude Code in its conversation** (on by default). Reopening with it on types this command in the shell, which starts in the working folder:

```sh
claude --resume <conversation ID> --model opus
```

Only these startup flags are passed again. Other flags (`--system-prompt`, `--mcp-config`, `--settings` and so on) can hold secrets, so they are not recorded.

| Flags passed again | Values passed again |
| --- | --- |
| `--model`, `--effort`, `--agent` | Values of letters, digits and symbols such as `.` and `-` only |
| `--permission-mode` | `plan`, `dontAsk`, `manual` |
| `--chrome`, `--no-chrome`, `--ide`, `--verbose` | (no value) |

Flags that relax permission checks (`--dangerously-skip-permissions`, and `--permission-mode` with `bypassPermissions`, `acceptEdits` or `auto`) are never passed again, so the resumed Claude Code asks for permissions as usual.

In these cases nothing is typed, and the command is suggested as before:

- The conversation ID is unknown (Claude Code in a local shell of an sshc engine on Windows, a host that is not Linux, and so on)
- The working folder is unknown or gone
- Claude Code had already exited to the shell prompt before the stop

The command is typed once, in the first shell of the reopened session, and not again if Claude Code fails to start. Turn off **Resume Claude Code in its conversation when reopening sessions** in **Settings → Sessions** to leave the choice out of the question.

### What is not reopened

- Sessions in the agents workspace are not reopened.
- After a crash or power loss, sessions opened and folders changed in the last five seconds or so can be missing from the record. The engine rewrites the record every five seconds while it runs.

### Reading the working folder

| Session | Where the working folder comes from |
| --- | --- |
| SSH | OSC 7, or a title of the form `user@host: ~/dir`, which bash sets by default on Debian and Ubuntu |
| Local shell on Linux | The engine reads it directly |

An SSH session with neither, or with a folder whose name contains quotes, `\`, `&` or similar symbols, is reopened in the home directory, because some login shells would read those symbols as part of a command.

### What the record holds

The record holds connection names, folder paths (with the host's home folder for SSH sessions), and the Claude Code conversation ID and flags passed again, never passwords or output, and is never synchronized to other machines.

**Duplicate session** also starts in the working folder of the original session.

## Terminal controls

### Scrollback and search

- Scrollback search with `Ctrl/Cmd+F`, with case, regex, match highlighting, and result navigation. It is not available while only Claude Code's chat is shown
- 1,000–100,000 lines of browser scrollback
- A 16 KiB–4 MiB engine replay buffer
- Clearing the screen with `Ctrl+L` in bash or zsh keeps the cleared output in the scrollback (`clear` empties the scrollback too)
- **Save scrollback to a file** in the terminal's **…** menu saves the whole scrollback, screen included, as a text file, with wrapped rows joined (**Copy recent terminal context** takes up to 200 rows)

### Session logs

Turning on **Save a log of each session to a file** under **Sessions** in Settings keeps writing the lines the terminal showed, as text, to one file per session. It is off by default.

- The lines written are those that scroll off the top of the screen and those on a screen that is erased. A line still on the screen is written once it scrolls off or the session ends; when the session ends, the lines still on the screen are written too.
- A program that redraws the same rows (Claude Code, for instance) leaves only what it drew last. What a full-screen program such as vim draws is not written, nor what tmux draws for a connection opened in tmux.
- For an SSH session, only the shell's output after authentication is written: neither the password prompt nor what was typed at it. The values of secret Snippet variables are replaced with `[secret]`, also when a value wraps at the right edge across several lines. A value with line breaks is replaced line by line; in a value of two or more lines, lines shorter than 8 characters are written as they are.
- Connecting, disconnecting, reconnecting and the end of the session are written as lines starting with `[sshc]`, with the time.
- A file is named `<connection>-<time opened>-<first 8 characters of the session ID>.log`; a local shell's starts with `local-`. One file holds up to 100 MiB, and nothing past that is written.

Each machine keeps its logs in the place below, and they do not sync to other machines. A remote session's log is written on the machine the session runs on. Android keeps no logs.

| OS | Place |
|---|---|
| Linux and BSD | `~/.local/state/sshc/session-logs` (`sshc/session-logs` under `XDG_STATE_HOME` when it is set) |
| macOS | `~/Library/Logs/sshc/sessions` |
| Windows | `%LOCALAPPDATA%\sshc\session-logs` |

To use another folder, choose **Change where logs are kept…** from that machine's … under **Machines** in Settings.

**Connections not logged** takes the connection name patterns whose sessions are not logged, one per line as in a .gitignore. With none, every session is logged.

```text
# Production hosts are not logged
prod-*
# but prod-web is
!prod-web
# nor are local shells
@local
```

- Patterns may use `*` and `?`, and are matched regardless of case.
- A line starting with `!` logs those again, and a later line wins.
- A change applies to the sessions opened after it.

### Input and encodings

- URL and path context actions, including previews and downloads of paths, and OSC 8 links
- Quick Commands and snippets
- Pre-send review for pastes containing line breaks or control characters
- OSC 52 clipboard, Kitty keyboard protocol and JIS keyboards (every OSC sequence sshc takes is listed in [Supported escape sequences](/en/reference/escape-sequences))
- Per-connection UTF-8, Shift_JIS, EUC-JP and ISO-2022-JP (a typed character that the encoding lacks is sent as `〓`)

### Text size

Besides the configurable font size, pinching two fingers on a terminal, or turning the wheel with Ctrl held (a trackpad pinch does the same), changes that terminal's text size between 8 and 32 px.

- The page does not zoom.
- The size applies only to that terminal's display and is not saved automatically.
- Changing the font size in the settings returns to the configured size.
- When the size changes, the terminal shows the current size at its top right for about 3 seconds. While it differs from the configured size, [Reset] and [Make default] buttons appear beside it.
  - [Reset] returns to the configured size.
  - [Make default], once you confirm, saves the current size as the font size of the preset in use. Other open terminals change to it right away, and sizes changed for the moment in other terminals are no longer used. If saving fails, the terminal keeps its temporary size.
- Pressing Ctrl in the middle of a scroll does not change the size. A trackpad keeps sending the scroll for a while after the fingers lift, and Ctrl+Space or the like may be pressed during it.
- With the font size left blank in the settings, the text is 13 px on a phone and on a PC alike. To make it larger on a phone only, create a [preset](/en/reference/settings#presets) for the phone and set its font size.

### Rendering and display

| Feature | Behaviour |
| --- | --- |
| WebGL rendering | Falls back to the DOM renderer automatically when unavailable or when a background image is active. An option disables WebGL permanently |
| Program background | When a full-screen program such as Vim paints the screen, or a program sets the background colour (OSC 11), the padding and the header on a PC take that colour, with the header text changed so it stays readable. Off, Automatic or Always under Settings → Terminal → Display |
| Ligatures (`->`, `!=` and so on) | Only when turned on in the settings, with every character kept in its own cell position |
| Background image library | Uncompressed, with search, selection, rename, delete, a 1–1024 MiB capacity (**Settings → General**), and atomic updates to preset and per-connection references |
| Cursor | Static in Terminal and the SFTP text editor when the operating system requests reduced motion |

### When the display looks broken

**Reload terminal**, the circular arrows button in the terminal's header on a PC, rebuilds only what is shown. On a phone, while only the Claude Code chat is shown, and when the session's name would not fit beside the button (in a split pane, for example), choose it from the terminal's **…** menu. Use it when the display looks broken or stops updating. The connection, the shell and the running program carry on.

- The screen and the recent output are fetched again from the sshc engine. Older output that is no longer in the engine's buffer does not come back to the scrollback
- When the program itself printed a broken screen, reloading does not change it. Use the program's own redraw, such as `Ctrl+L`

### All sessions at a glance on a phone

On a phone held upright, tapping the session name in the terminal's top bar lays out the open sessions as tiles, in the same order as the sidebar. Tapping a tile opens that session.

| Part of a tile | What it shows |
| --- | --- |
| Thumbnail | The session's last screen, as it was when the tiles opened. It does not change while they are open |
| Status mark and title | The same as the sidebar row |
| Message | The latest message from the program (Claude Code and others). A program that waits or failed has it framed |

- A session not yet shown in this browser has **No preview** in place of the thumbnail.
- When the tiles open, the terminal shrinks into its own tile. Tapping a tile grows its thumbnail to the size of the terminal. **Close** and Android's Back return to the session that was shown.
- With the operating system's reduce motion setting on, nothing shrinks or grows.
- A pinch on the terminal changes the text size, so a pinch does not open the tiles. They do not open on a phone held sideways or on a PC.

### Session details on the right

On a computer, **Session details** at the right of the terminal's heading shows the details of the selected session on the right of the screen. Press it again to close them. They start closed, and each browser remembers whether they are open.

In a [split view](split-view.md), open them with **Show session details** in a pane's **…** menu. They follow the pane you are using.

| Item | What it shows |
|---|---|
| Changed files | The files Claude Code has changed, with the lines added and removed. The last one changed is at the top. Press one to open its [preview](#previewing-a-path) |
| Port forwarding | The [port forwards](#port-forwarding) of this session. A forward that is not working shows why |
| Working directory | The folder the shell is in. In a session opened from a saved connection, press it to open the folder in SFTP |
| Destination | The connection's name, and the VPN it goes through |

**Changed files** appears only in a session [whose chat is available](#when-the-chat-is-available). It counts what the chat has loaded, and only the changes Claude Code made with its file-editing tools: files changed by a command are not counted. Lines add up with each change, so the numbers can differ from a Git diff.

The details are not shown in a window narrower than 1280px or on a phone. Opening them makes the terminal narrower, so when there is no longer room for **Side by side**, only the terminal is shown.

### Keep screen on

**Keep screen on**, under the heading that names the preset in a terminal's "…" menu, keeps the screen from turning off while Terminal is shown (Screen Wake Lock API). It applies to every terminal and is saved in the preset the client (the machine that shows the screen) uses. It appears only when the browser opened sshc over HTTPS or `localhost`.

### Visibility reports and the status line

Visibility reports (mode 2033): a program that asks is told whether any browser shows the terminal, so it can stop drawing while nobody sees it. A program on the server therefore learns whether someone is looking at the terminal. sshc answers "not visible" when:

- No browser shows the session
- Its tab is in the background
- It is out of the split view or off the screen

The VT320 status line (DECSSDT, DECSASD): when a program shows it, it appears as one line under the terminal, and the program is told the terminal has one row fewer. Only the line a program writes (DECSSDT 2) is supported. The indicator line the terminal writes (DECSSDT 1) is not shown.

## Showing Claude Code as a chat

When Claude Code runs in a terminal, a button that switches the view appears left of **…** in the header. Each press moves to the next view. Claude Code keeps running in the terminal, so you can switch at any time.

| View | What it shows |
|---|---|
| Terminal | The terminal alone, as usual |
| Side by side | A chat to the right of the terminal (on a computer, when the terminal is at least 900px wide) |
| Chat | The chat alone |

The view you choose is used for every terminal and is saved in the settings (Settings → Terminal → Claude Code chat → "Claude Code view"). With side by side chosen and no room for it (a phone), the terminal is shown. When the terminal has a background image, the chat shows it behind the conversation too. "Show the background image in the Claude Code chat" in the same place turns that off, and an image for the chat alone and the opacity of the colour over the image are chosen apart from the terminal's. "Chat background colour" makes the chat's background one colour of your choice.

The chat's look is chosen in the same place. Each setting changes only the chat, not the terminal.

| Setting | What it does |
|---|---|
| Chat font size | The size of the replies and your own messages (10–24px). Blank uses 13px on a computer and 16px on a phone. A number is used on both, and code and tables follow it. On a phone the text box stays at 16px or larger |
| Chat width | The width of the conversation and the text box: Narrow (560px), Standard (768px), Wide (1100px), or Full width |
| Chat font family | Same as the app, or Same as the terminal (the terminal's font setting) |
| Chat spacing | Compact, Standard, or Relaxed. It changes the line height, the space between messages, and the space between paragraphs |

In the chat you can:

- Send what you type to Claude Code. What you send while it works is queued by Claude Code
- See how the work is going. While Claude Code works, the chat shows the time it has taken and the last lines of the reply being written. When Claude Code retries after an API error, it shows the attempt, the seconds until the next one, and the error
- Stop the work (while the text box is empty, a stop button takes the place of send)
- Answer a permission question with the options Claude Code shows in the terminal (Allow or Deny when they cannot be read)
- Read the plan Claude Code proposes in plan mode, and answer whether to proceed
- Answer a question from Claude Code by pressing one of its options. When it asks several questions, or one that takes several answers, choose an answer for each and send them with **Send answers**. Answered questions stay in the conversation with the answers you chose
- Send images. Choose them with the button left of the text box, or paste them into it (PNG, JPEG, GIF, WebP, up to 20 MiB each)
- Type `/` and pick a command
- Copy the code in a reply with the button at the top right of its block. In a diff (a `diff` code block), added and removed lines are coloured
- See the images you pasted and the ones Claude Code read (press one to show it larger)
- Leave a message half-written. It is still there after you look at another session or reload the page. It is cleared when you send it, when the time to undo closing its session has passed (as soon as the session is closed if that is off), and when you sign out or lock the vault. Attached images are not kept
- See what waits in the queue. **Stop the work and send now** stops the current work and sends it at once
- While you read back, go to the latest message with the down arrow above the text box. A dot on it says that a new reply arrived, or that Claude Code is waiting for a permission or an answer
- Load earlier messages. Scrolling back to the start of the conversation loads them. With that turned off in the settings, **Load earlier messages** at the start of the conversation loads them

On a PC, Enter sends and Shift+Enter starts a new line. Ctrl+Enter (⌘+Enter on a Mac) sends too. With "Send with Enter in the chat on a PC" off in the settings, Enter starts a new line and Shift+Enter sends. A phone follows the text box setting ("Send with Enter in the phone's text box").

The font size shortcuts (Ctrl with `+`, `-`, and `0` by default), pressed in the chat, change the size of that chat's text. As in the terminal, the changed size is not saved.

On a PC, each changed file has a line of its own with the number of lines added and removed, and so does each tool that failed or is still running. Other finished tools, such as reads and searches, become one line when they run in a row. Press a line to open it.

On a phone the key bar is hidden while the chat is shown, and all tools run in a row become one line. Press the line to open it.

### When the chat is available

- Claude Code runs in one of these shells:
  - A local shell on the same machine as the sshc engine, with the sshc engine on Linux or macOS (only Linux has been verified)
  - The shell of an SSH host that runs Linux and allows SFTP and running commands. Nothing has to be installed on the host. Choosing the host as the [remote session](/en/features/remote-session) works too
- Claude Code is not inside tmux. Hosts set to **Open in tmux**, and Claude Code run inside screen or a container, cannot be read either

Otherwise the switch is not shown and the terminal is shown alone. The conversation is read from the transcript Claude Code writes on that machine. On an SSH host it is read over SFTP on the same connection, and images sent from the chat are written to the cache folder of the host (usually `~/.cache/sshc/attached-images`).

## Input and clipboard

### Selecting and copying

Normal text-selection copying stays inside the browser and does not require OSC 52. Configure automatic copy-on-select and right-click paste under **Settings → Terminal**.

Inside a program that uses the mouse, such as Claude Code, vim or tmux, a drag goes to that program. Hold Shift (Option on a Mac) while dragging to select the terminal text instead.

**Copy with colors** in the terminal's **…** menu also copies the selection as HTML that keeps its colors and the terminal's background. A document keeps the colors when pasted into, and a place that takes only text gets the text. OSC 8 links stay as their text.

### Reviewing a paste

A paste containing line breaks, a final Enter, terminal control characters, or Unicode bidirectional control characters is not sent immediately. sshc shows the target, logical line count, and a bounded preview with control characters made visible. Bidirectional control characters reorder how the text is shown, so the preview starts open and shows them as `\u{2067}`. Edit the text in the review dialog, and the line count and warnings update with it.

You can choose:

- Cancel
- Paste the edited text
- Remove exactly one final Enter first

Neither the preview nor the original paste is stored. The review stays open while the terminal display changes, and is withdrawn when a reconnect replaces the shell.

### Pasting an image

Paste an image into a terminal that is running Claude Code, and `[Image #1]` appears in Claude Code's prompt, so the image goes with what you send. A copied screenshot can be pasted as it is.

- PNG, JPEG, GIF and WebP, up to 20 MiB each
- Paste with Ctrl+V (Command+V on a Mac), Ctrl+Shift+V or a right click
- In an SSH session the image is written to the cache folder on the remote host (usually `~/.cache/sshc/attached-images`) and Claude Code is given its path. Files older than an hour are removed the next time an image is handed over
- Pasting works only in a terminal where sshc can find Claude Code. The conditions are those of [When the chat is available](#when-the-chat-is-available): Claude Code in a local shell of an sshc engine on Windows, or inside tmux, cannot take a pasted image. Claude Code that has not been sent anything yet can

### OSC 52

OSC 52 lets remote software write to the device clipboard. It is off by default. Turn it on only while you use connections you trust.

Turned on, it applies to every terminal, whatever the connection. Switch it under **Settings → Sessions** or under **All machines** in a terminal's "…" menu.

- While it is off, sshc says once per terminal that it blocked a program's copy. Dragging over Claude Code's screen to copy shows this notice too.
- It also lets a program write images and HTML through the Kitty clipboard protocol (OSC 5522).
- A program that turns on paste events (mode 5522) can also be given what is pasted, images included.
- Replaying past output does not repeat OSC 52 copies or copy notifications. New copy requests are processed even when they contain the same text.

### Keyboards

Kitty keyboard mode answers the remote application's query and follows its requests, including the levels that report key releases. A JIS option sends the yen key as backslash.

Mobile adds a special-key row for Ctrl, Alt, Esc, Tab, and arrows. Ctrl, Alt, and Shift work like this:

| Tap | Result |
| --- | --- |
| One tap | Applies to the next key only |
| A quick double tap | Locks it until you tap it again. A locked key is underlined |

When the keys don't fit the width of the screen, swipe the row sideways. The side with more keys fades out, and no key is shown cut in half. **Type into the terminal** and **…** stay at the ends of the row while it scrolls.

Put the **Arrow joystick** on the key bar to send all four arrows from one key.

| Gesture | Result |
| --- | --- |
| Hold and push | Sends the arrow you push toward, and repeats it while you keep pushing |
| A quick flick | Sends that arrow once |
| A tap | Sends nothing |

While you hold it, a dial above the key shows the arrow being sent. The repeat delay and the up-and-down and left-and-right speeds are under **Joystick** in **Menu → Key bar**.

### Command boundaries (OSC 133)

When the shell reports where each command starts and ends through OSC 133 (shell integration), a line left of the command and its output shows how it ended (faint grey for success, red for failure, yellow while it runs). When the exit code is not known, as for a command running when the connection was lost, the line is faint grey and the result reads “Ended”.

When a shell started inside a command also reports through OSC 133, such as the shell of the host you `ssh` to, the outer command (`ssh`) reads “Ended” as soon as the inner shell shows its first prompt. The outer command's own exit code and the time it took are not shown.

- Pointing at the line (tapping it on mobile) shows the exit code, the time taken, when and in which folder it started, and **Copy output** and **Save output to a file**. As in session names, the folder starts with `~` under the home folder.
- While you scroll back through long output, its command and result stay at the top of the terminal. Pressing them goes to the command's line.
- The scrollbar marks where the commands are, in the same colours.

Each of these can be turned off under **Settings → Terminal → Behaviour**. The sshc engine times the commands, so the times are right for the history of a session reopened later, too.

### Click to move the cursor

When the shell reports where typing begins through OSC 133, clicking the line you are typing at a prompt (tapping it on mobile) moves the cursor there. sshc sends one left or right arrow key for each character between the cursor and the click, as Ghostty's `cursor-click-to-move` does.

It does nothing once the typed line wraps, or while a program that uses the mouse is running.

### The mobile text box

On mobile, a text box below the special keys is always shown. Japanese conversion finishes inside the box, and only the finished text reaches the terminal.

| Action | Result |
| --- | --- |
| Enter | Starts a new line. The Enter that confirms a conversion does not send |
| **Send** beside the box | Sends the text the way a paste does, then presses Enter |
| Sending an empty box | Presses Enter alone, for example to confirm a choice in Claude Code |
| “Send with Enter in the phone's text box” on, in **Settings → Terminal** | Enter sends, and Shift+Enter starts a new line |
| Ctrl+Enter (⌘+Enter on a Mac) on a hardware keyboard, with it off | Sends |
| The key bar's **Type into the terminal** key | Hides the box to type straight into the terminal. Pressing it again brings the box back |

Text with line breaks is sent as one paste when the program in the terminal uses bracketed paste. Otherwise, and whenever the text has control characters or bidirectional control characters, it opens the same review as a paste and is sent only when you accept it.

While the line holding the cursor ends in a question such as `Password:` or `パスワード:`, a password field takes the place of the box. What you type is hidden, is not stored, and is sent with Enter, and what you were writing comes back when the question is over.

Text you have not sent stays with its session, as in the chat's text box: it is still there after you look at another session or reload the page.

### The mobile keyboard

Opening the on-screen keyboard does not change the rows of a shell's screen. The screen slides up so the cursor and the last line sit above the keyboard, programs such as Claude Code do not redraw, and closing the keyboard slides it back. A screen that fits above the keyboard, such as a prompt near the top, does not move.

A full-screen program (one that uses the alternate screen, such as vim) gets fewer rows so that it fits above the keyboard. A phone held sideways does the same, as before.

**Menu → Key bar → Keyboard** chooses when the keyboard opens. Each settings preset keeps its own.

| Setting | When on | Default |
| --- | --- | --- |
| Reopen the keyboard when you come back to the app | A keyboard that was open when you left the app opens again when you come back | Off |
| Don't open the keyboard when you tap the terminal | A tap only opens links and moves the cursor. The text box or the button at the right end of the key bar opens and closes the keyboard | Off |

## Links and remote paths

### Opening links

OSC 8 links and detected URLs open in the system browser. Ctrl-click (⌘-click on a Mac) opens one at once, except an OSC 8 link whose text is a different address from where it goes: that opens a menu showing the real destination first.

Text hidden with the conceal attribute (SGR 8) is left out of detected URLs and of the text of OSC 8 links. The menu showing the destination puts the destination's host on a line of its own.

A long URL that wraps at the right edge opens as one URL however many rows it takes, including when a program such as Claude Code breaks it at the edge itself and indents the rest. A URL broken over the rows of a table cell also opens as one URL from any of those rows. On a phone or tablet, a tap on a URL or an OSC 8 link opens a menu showing the destination. An OSC 8 link opens the destination its program named, however many rows its text takes.

URLs and paths on the screen are underlined in the accent colour.

| Where | What is underlined |
| --- | --- |
| A PC | Only the one under the pointer |
| A touch screen | Every one that a tap opens, all the time, because a finger cannot point at a link to find it. Turn it off with **Always underline links** under **Settings → Terminal → Behaviour** |

### Going to and from SFTP

- A path an SSH session printed (from the preview's “…”) or the current working directory reported through OSC 7 (OSC 9;9 from PowerShell or cmd on Windows) can open SFTP at the same host and directory.
- SFTP can also open a terminal at its displayed directory: an SSH session for a remote tab, or a local shell on the engine machine for a local tab.

### Previewing a path

Click a path starting with `/` to show that file over the terminal at once, with no menu to choose from first.

| File | Limit | How it is shown |
| --- | --- | --- |
| PNG, JPEG, GIF, WebP, BMP and SVG images | 8 MiB | As an image |
| UTF-8 text | 2 MiB | In a read-only editor, colored by its file name. Markdown is shown as source |
| Audio (`.mp3`, `.wav`, `.m4a`, `.ogg`, `.flac` and more) | | In the browser's own player |
| Video (`.mp4`, `.webm`, `.mov` and more) | | In the browser's own player. The engine reads only the parts the player asks for, so seeking in a long video starts at once |

- Which formats play depends on the browser (HEVC in a `.mov`, for example, may not play in Chrome). When a file cannot play, the reason and **Download** are shown.
- A file that cannot be previewed, is too large, or cannot be read with your permissions still opens with the reason.
- Any file can be saved to the browser's machine with **Download**. A file from an SSH session joins the transfer list like any other download.
- The image line Claude Code prints when it sends one (`[image] /tmp/….png`) opens the same way.
- The preview's “…” has **Copy full path**, and for an SSH session also **Browse in SFTP**, **Edit with SFTP** and **Download with SFTP**.

### Where the file is read from

The file is read only when you click its path. The kind of session decides where from.

```mermaid
flowchart TD
  press["Click a path"] --> kind{"Kind of session"}
  kind -- Local shell --> engine["The engine's machine"]
  kind -- Shell in a remote session --> target["That engine's machine"]
  kind -- SSH --> host["That host"]
```

The files of a session opened in a remote session are read by the engine that runs the session. For an SSH session, that is the connection of that name in that engine's configuration.

### Which paths become links

Long paths that programs such as Claude Code split at the right edge and continue on indented lines are recognized as a single path. Names may contain Unicode characters, including Japanese.

| Form | Example | How it opens |
| --- | --- | --- |
| Absolute path | `/tmp/x.png` | As it is |
| Path with spaces | `"/tmp/画面 1.png"`, `'/tmp/画面 1.png'`, `/tmp/画面\ 1.png` | Enclosed in quotes, or with a backslash before the space |
| Inside backticks | `` `/tmp/x.png` `` | The path part |
| After a label or symbol | `Saved to:/tmp/x.png`, `保存しました：/tmp/x.png`, `→/tmp/x.png` | The path part |
| In a tool line or Japanese text | `Read(src/app.ts)`, `画像は~/shots/a.pngに保存しました` | The path alone |
| `file:` URL | `file:///tmp/画面%201.png` | The decoded path |
| Relative path | `artifacts/shot.png`, `report.md` | From the working folder of the program that printed it |
| From the home folder | `~/shots/a.png`, `$HOME/shots/a.png`, `${HOME}/shots/a.png` | From the session's home folder |
| Windows form | `C:\Users\aida\x.png`, `C:/Users/aida/x.png` | In a local shell, once the engine is confirmed to run Windows |

Trailing `:line:column` and sentence punctuation, including `。`, `、` and `）`, are removed from the path.

These are not linked:

- Ambiguous unquoted output, to avoid opening only part of a path
- File URIs with a host, such as `file://host/…`
- The `~user/` form
- Windows paths in SSH sessions or shells in a remote session

### Relative paths and the home folder

A relative path can be clicked when its name ends in a common extension: images, text and source code, PDF, audio, video and archives (for example `.png`, `.svg`, `.md`, `.py`, `.json`, `.mp3`, `.mp4` and `.zip`).

| Session | Working folder | Home folder |
| --- | --- | --- |
| Local shell on Linux | The engine looks it up | The engine machine's home |
| Shell in a remote session | On Linux, the engine looks it up | The home returned by SFTP |
| Local shell on macOS or Windows | The folder the shell reported through OSC 7. It cannot open the path when the shell reports none | The engine machine's home |
| SSH session | The folder the shell reported through OSC 7. It cannot open the path when the shell reports none | The home returned by SFTP |

If the home folder cannot be read, sshc explains why the path cannot be opened.

### Moving between previews

While a preview is open, the left and right arrow keys, or **Previous** and **Next**, move to the other files the same terminal printed (paths ending in the extensions above).

- While text is shown, the arrow keys inside the editor move its cursor.

## Images and character widths

### Which images are shown

Images are drawn inside the terminal. Try them with `chafa`, `img2sixel`, `timg`, or `imgcat`.

| Format | What is shown |
| --- | --- |
| SIXEL | Everything |
| iTerm2 inline images (OSC 1337 File=) | PNG, JPEG, and GIF, also when the file size in bytes (`size=`) is omitted. It does not animate |
| The kitty graphics protocol (experimental) | Only images sent as data, including those shown at the position of text (Unicode placeholders) |

An image sent with Unicode placeholders moves with the text when the screen scrolls or is redrawn. Selecting and copying it leaves out the characters that mark its position.

Sending a kitty image by file path or shared memory, animations, and placements relative to another image are not supported, and sshc says so when a program asks.

### Image limits

| What | Limit | Beyond it |
| --- | --- | --- |
| Images kept by each terminal | 32 MB | The oldest are dropped |
| Size of a single image | 4096 × 4096 pixels | Not shown |
| Kitty image as sent | About 7.5 MB | Not accepted |
| Kitty images sent only to be stored (`a=t`) | Another 32 MB | The next one is refused |
| Kitty images shown at the position of text (`U=1`) | Another 32 MB | The oldest are dropped |
| Placing a stored kitty image (`a=p`) | Four 4096 × 4096 images a second | The rest are refused |
| zlib-compressed image (`o=z`) | Inflates to its declared size | Not shown when it inflates past it |

Placements are limited because each one decodes the image again.

### When images are cleared or skipped

- When an image sent in chunks is refused partway through, the images already shown in that terminal are cleared as well.
- Reopening a session redraws images from the retained output. An image the engine could only keep part of is skipped instead of printed as text.

### Character widths

Character widths follow the Unicode 17 tables. Emoji, including recent ones, take two cells, so programs that print emoji (Claude Code, for example) stay aligned with the text after them.

Emoji joined with ZWJ (👨‍👩‍👧), flags (🇯🇵), emoji with a skin tone (👍🏽) and characters with VS16 (❤️) are counted according to the program's mode 2027 (grapheme clusters).

| Mode 2027 | How they are counted | Width of the family |
| --- | --- | --- |
| On | As one character | Two cells |
| Off | Each character, as wcwidth counts it | Six cells |

With it off, the cursor stays where programs counting with wcwidth expect it.

In a local shell on Windows, mode 2027 and the VT320 status line have no effect: Windows' ConPTY sends these sequences ahead of the text around them. They work on hosts reached over SSH from an sshc engine on Windows.

## Local shells

### Opening one

**New session** in the session list opens the same picker SFTP uses for its destination.

| Choose | What opens |
| --- | --- |
| **Local shell** at the top | The shell chosen in **Default local shell** under **Settings** → **Sessions**, or the system login shell when none is chosen |
| Search, recent connections and groups | An SSH host |
| Type `user@host[:port]` in the search, then **Connect** | Connects without saving |
| Type `user@host[:port]` in the search, then **Save as a connection and connect** | Writes a Host block and connects (in a [remote session](./remote-session#which-engine-a-session-opens-on), on the remote engine's machine) |

A session opened without saving has no connection name, so SFTP, startup Snippets and saving a forward to the connection are not available for it.

Local shells use the same subsystem as SSH: search and Quick Commands both apply.

### Environment variables

On macOS and Linux, sshc supplies the terminal information needed by line editors such as zsh and fish even when the engine was started as a background service.

| To | What is passed |
| --- | --- |
| Local shells | `TERM=xterm-256color`, `COLORTERM=truecolor`, `TERM_PROGRAM=sshc`, `TERM_PROGRAM_VERSION` and `SSHC_SESSION_ID` |
| SSH hosts | `COLORTERM=truecolor`, which the host receives when its sshd lists it in `AcceptEnv`. A `COLORTERM` in `SetEnv` is sent instead |

`TERM_PROGRAM` changes with the name chosen in the setting below.

`SSHC_SESSION_ID` is the ID of the shell's own session. Programs running in the shell, such as Claude Code, can control their own session with `self` in [`sshc terminal`](/en/reference/cli#terminal-control).

Local shells do not get the variables the terminal that started the engine set for itself (`TERM_PROGRAM`, the `GHOSTTY_` ones, Windows Terminal's `WT_SESSION` and so on). When the engine was started inside tmux, screen or Zellij, local shells do not get the variables that identify that session either (`TMUX`, `STY`, `ZELLIJ` and so on). Your own settings, such as `TMUX_TMPDIR`, are passed.

### Name told to programs

Programs such as Claude Code choose how to send images and notifications from the terminal's name. A program that does not know the name sshc sends nothing, even in a form sshc accepts. **Name told to programs** under Settings > Terminal > Behaviour lets you choose another terminal's name.

With Claude Code 2.1.357 the name changes the following.

| Name | Desktop notifications | Thumbnails of images it reads |
| --- | --- | --- |
| sshc (default) | Not sent | Not sent |
| Ghostty | Sent with OSC 777 | Sent with the environment variable `CLAUDE_CODE_IMAGE_THUMBNAILS=1` |
| kitty | Sent with OSC 99 | Sent with the environment variable `CLAUDE_CODE_IMAGE_THUMBNAILS=1` |
| iTerm2 | Sent with OSC 9 | Not sent |

- sshc answers the query for the name and version (XTVERSION) with the chosen name, which also reaches programs on SSH hosts.
- Local shells also get the environment variables that terminal sets, such as `TERM_PROGRAM`, from the next shell you open. `TERM` stays `xterm-256color`.
- Programs look up the name when they start, so restart the ones already running.
- A program may use something only the chosen terminal has. If the display or the controls misbehave, go back to sshc.

### Windows

On Windows the default local shell is PowerShell 7 when it is installed, otherwise Windows PowerShell.

PSReadLine 2.0, which comes with Windows PowerShell 5.1, can show the line being typed away from its prompt after the terminal's width changes. Install PowerShell 7, or update PSReadLine from the terminal:

```powershell
Install-Module PSReadLine -Scope CurrentUser -Force -SkipPublisherCheck
```

## Titles and notifications

| What shells and programs send | Where it appears |
| --- | --- |
| Titles through OSC 0/1/2 | The pane header and the session list name. While a command runs for a second or longer in a local shell, its name goes in front (engines on Linux and macOS only). Claude Code is shown with its folder (`Claude Code ~/src`) until its conversation has a title |
| Notifications through OSC 9/99/777 | Unread marks, and browser notifications with a sound while the sshc tab is in the background |
| Progress through OSC 9;4 | A line along the bottom edge of the pane header, and a ring at the start of its session list row, even while you are viewing another session |

When two or more sessions have the same name and the same destination, the second and later ones get a number after the name (`bash ~ 2`). This tells apart several local shells opened in the same folder, both in the list and in the header.

- The numbers follow the order in which the shells started. A number goes away or changes when you move to another folder, or close a session opened earlier.
- [Names you gave yourself](./workspace#actions) and titles sent by programs are not numbered.

See [Titles and notifications](/en/terminal/notifications) for details, including the Claude Code and Codex settings.

sshc never infers program state from ordinary shell output or reruns arbitrary commands on its own.

## Port forwarding

Manage Local forwarding, Remote forwarding and Dynamic SOCKS per SSH connection.

| Kind | Direction |
| --- | --- |
| Local forwarding | Opens a port on the engine side and connects from the SSH server |
| Remote forwarding | Opens a port on the SSH server and connects from the engine |
| Dynamic forwarding | Opens a local SOCKS endpoint |

See [Port forwarding](/en/terminal/port-forwarding) for setup details.

When closing a session asks first, **Keep it open** has the focus. Press Tab to focus **Close**, then Enter to confirm.
