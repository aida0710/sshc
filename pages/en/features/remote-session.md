---
title: Remote sessions
description: Make the whole screen, from terminals, connections and SFTP to settings, the sshc engine that stays up on an SSH host.
---

# Remote sessions

![The remote session menu with the engine on an SSH host chosen](/images/remote-session-desktop-en.png)

Use a remote session to keep long jobs and agents running after the client is shut down. It runs your terminals on the sshc engine of another machine. **Remote session** at the bottom of the sidebar chooses which engine.

Keep an sshc engine running on an SSH host (an always-on server, for example), and the browser of the client (the machine that shows the screen) can use that engine's terminals. They keep running there after the browser is closed or the client is shut down.

A regular SSH session differs in which engine holds the connection. The client's engine holds it, so the session ends when the client's engine stops. A remote session runs on the host's engine, so it stays connected when the client's engine stops.

While a remote session is chosen, the whole screen is the remote engine's machine's:

- The terminals (sessions and [workspaces](./workspace))
- Home, Connections, SSH Config and History
- SSH Keys, Known Hosts and Remote Keys
- The vault (passwords, key passphrases, OTP and changing the master password)
- VPN and Diagnostics
- SFTP. "Local" is the files of the remote engine's machine. Uploads and downloads from the browser pass through the client's engine to the remote engine.
- Snippets
- The settings the engine uses (connections, the session limit, the start folder, SFTP transfers, the vault's auto-lock and the machines)
- Sync, About and updating sshc

The machine named in the text of these screens changes too, from "the client" to the connection name (bastion, for example).

These stay the client's whatever engine is chosen:

- Signing in to the screen
- How the screen looks and is used: the theme, the accent colour, the language, the terminal's look and controls, the shortcuts, the key bar and the notification sound. They come from a preset of the client, so a phone that chooses a PC's engine keeps its phone settings
- The list in **Remote session** and which one is chosen
- The screen's layout (the SFTP tabs, folded workspaces and so on)

While a remote session is chosen, **Settings** has separate screens for the client's settings and the host's. Choose which to open from the bands in Menu ([Settings](/en/reference/settings#while-a-remote-session-is-chosen)).

- The host's session, SFTP transfer and vault auto-lock settings open from **Settings** in the host's band.
- The settings for how the screen looks and is used open from **Presets** in the client's band.
- For each host you can choose which of the client's presets draws its screen: choose the preset under **Preset to edit** in the client's settings, then press the button that carries the connection name, such as **Use on the screen of bastion**.

## Usage

1. Install sshc on the host and keep its engine running, for example with `sshc service install`. Using the same version as on the client is the safest choice.
2. Connect to that host once from a terminal on the client to confirm its host key. Save any passphrase or password it needs in Connections.
3. Open **Remote session** at the bottom of the sidebar and choose the host from **Add an engine…**. Until the host answers, its name and **Connecting** appear above **Remote session**. If it cannot be added, the reason appears above **Remote session**. When the sshc engine is not running on the host, **How to fix** lists the commands to run there, each with a button that copies it. Once the engine runs, choose **Try again**. **×** hides the reason.
4. Choose the host in the list: the workspaces and sessions become that engine's.

The keyboard switches too. By default Alt+Shift+PageDown / Alt+Shift+PageUp go to the next and previous one, and Ctrl+1 to Ctrl+9 (Command+1 to Command+9 on a Mac) to the first to ninth in the list; the first is localhost. Typing "remote session" in the command search lists them by connection name as well. Change the keys in **Settings → Keyboard shortcuts**.

While a remote session is chosen, every screen has a frame around the whole window and a tag with the connection name at the top edge. They go away when you switch back to localhost. In the Android app, the frame's corners follow the rounded corners of the screen, so the frame is not cut off there.

If you do not want the frame, choose **Tag** (the tag alone) or **None** under **Shown during a remote session** in Settings → Appearance. The **Remote session** button at the bottom of the sidebar names the connection whichever you choose. The choice is saved in the preset and is synced like the other settings.

The colour of the frame and its tag is the first of these:

1. The connection's colour: the **Colour** under **Display & terminal** of that connection in the client's Connections. **Open connection settings** in the "…" of its row in **Remote session** opens it too. While a remote session is chosen, this switches back to localhost first, because Connections then shows the remote engine's connections
2. **Remote session frame colour** under the client's **Settings → Appearance**
3. The accent colour

Switching engines keeps the terminals you were shown behind the new engine's. When you switch back, their scrollback, the size you zoomed the text to and what you were typing in a phone's text box are as you left them. What is kept is the terminals that were shown and as many more as the setting for terminals kept behind allows.

Switching engines opens the session you last had open on that engine. If it has been closed, the session at the top of the sidebar opens instead (sessions in hidden workspaces are not picked).

Each browser tab chooses its own engine. Switching in another tab leaves this one alone, so each tab can work with a different machine. A tab keeps its choice after a reload, and a new tab starts with the engine chosen last. The session you last had open is also remembered by this browser tab alone: after a reload, the top of the sidebar opens first.

Each host's **…** offers **Engine information…**, **Open connection settings** and **Remove from the list**. Removing it stops neither the host's engine nor its terminals.

Renaming the connection in Connections renames it in this list too. The connection stays open, so terminals you have open keep working. Changing the alias by editing the file in SSH Config does not update the list: remove the old name and add the new one.

If the chosen host's vault is locked, the terminal area shows a field for that vault's password. Pressing the chosen row in **Remote session** again opens the unlock dialog too. The client's engine passes the password to the host's engine inside the SSH connection and does not save it on the client. Once the vault is unlocked, the session the lock kept from opening opens.

## Which engine a session opens on

With a remote session chosen, every action that opens a session opens it on the chosen engine.

| Action | Opens on |
|---|---|
| **New session** in the sidebar | The chosen engine |
| **Connect** in Connections | The chosen engine |
| **Connect all** in Connections | The chosen engine |
| **Open a local shell** on Home | The chosen engine |
| A connection card on Home (double click, a tap on a touch screen, or **Connect** in its **…**) | The chosen engine |
| **Open Terminal here** in SFTP | The chosen engine |

Home, Connections and **New session** in the sidebar list the connections of the remote engine's machine. Adding, editing or removing a connection changes that machine's `~/.ssh/config`.

## Connection status

**Remote session** at the bottom of the sidebar shows how the connection is going, on every page.

| Shown | Meaning |
|---|---|
| ● Remote session | Connected, and the list can be read |
| Connecting | Waiting for the host. It appears once reading the list takes longer than 0.6 seconds, on the tag at the top edge as well |
| Loading | Reading the client's session list |
| Can't connect (red) | The host could not be reached |
| Locked (red) | The host's vault is locked |
| No vault (red) | The host has no vault yet |
| Can't be used (red) | The two versions of sshc do not work together |

The list also marks each host **Connected** or **Not connected**. **Not connected** is not a failure: the client just holds no SSH connection to it yet.

While it waits, the terminal you had open on that host stays on the screen, and you can type in it. For a host you choose for the first time, or one with no session open, the terminal area shows the step and the seconds elapsed.

- Connecting to the host: the SSH connection is being tried. If the host does not answer, this waits until the connection times out (`ConnectTimeout`, 30 seconds by default). Once authentication has begun, one attempt waits up to 5 minutes, which includes waiting for a host key answer or a password.
- Waiting for the sshc engine on the host: the SSH connection is up. If the engine does not answer, this gives up after about 25 seconds.

During the wait too, you can go back to localhost with **Switch back to localhost** or from the list in **Remote session**. It stops the reads to the host, so the client's screens do not wait for them.

When the host stops answering while you use a terminal, sshc checks the connection and reconnects by itself. If the reconnect notice says **Some input may not have arrived**, check that what you typed last shows on the screen.

## When the host cannot be reached

While the session list cannot be read from the chosen host's engine, the middle of the terminal area says what happened and what you can do. The sidebar, **Remote session** and the other screens stay usable.

When the connection to the host drops while a session is on the screen, the last screen and the chat stay, dimmed, behind a large dialog that says what happened and has **Reconnect now**. Close it with **×** to read the screen behind, or, on a phone, to go to another screen; the terminal's own notice then says when it tries again. Once the connection is back, the dialog closes by itself and you go on from where you were reading.

It also shows when the list was last tried. The list is read again every few seconds, so this goes away by itself once the host can be reached.

- When the host cannot be reached: **Reconnect now** reads the list again at once. When the reason is known, the terminal area shows one of the sentences in the table below.
- When the host's vault is locked: enter the vault password there and choose **Unlock**.
- When the host has no vault yet: choose **Open Vault** and create it on the host's Vault page.
- When sshc on the host does not work with the client’s: both versions are shown side by side with their remote session compatibility numbers; the smaller number is the older sshc. When the host's is the older one, the update button there runs `sshc update --yes` on the host, and the line under it says how the update changes the host's number. While it runs, the seconds elapsed and what the host's `sshc` writes are shown as it is written; when it ends, the list is read again. Updating ends the sessions running on the host. When the host runs sshc under the Linux service, [local shells stay open](/en/guide/install#keep-local-shells-across-a-restart). Leaving the page does not stop the update on the host. If the client's sshc is the older one, updating the host does not help, so that button is not offered: **Check the client’s update** switches back to localhost and opens the update page of the client's sshc.

In every case, **Switch back to localhost** returns to the client's terminals. **Details** shows the error code and detail the engine returned, and **Engine information…** is also offered. From any other page, pressing the chosen row in **Remote session** again takes you to the terminal area.

| Shown | What to do |
|---|---|
| The sshc engine on 〈name〉 is not running | Run one of the commands listed under it on the host: `sshc service install` (start it as a service) or `sshc open` (start it without a service) |
| The host key of 〈name〉 has not been confirmed. | Connect to it once from a terminal on the client and accept its host key |
| The host key of 〈name〉 changed. | Find out why it changed, remove the old key in Known Hosts on the client, then connect again |
| The host key of 〈name〉 is marked as revoked, so sshc does not connect to it. | Check the entry in Known Hosts |
| Connecting to 〈name〉 needs a passphrase or password that is not saved. | Save it in Connections |
| The SSH server on 〈name〉 does not allow forwarding (AllowTcpForwarding). | Set `AllowTcpForwarding` to `yes` or `local` in the host's `sshd_config` |
| sshc is not installed on 〈name〉. | Install sshc on the host |
| The engine on 〈name〉 could not be verified. | Run `sshc status` on the host to check its engine |
| No answer after 〈seconds〉 s. | Check the host's power, its network and any firewall |
| The connection was refused. | Check that the host's SSH server is running, and its port |
| Could not connect to 〈name〉. (no reason) | See the error code in **Details**, or connect from a terminal on the client to find out |

## Engine information

**Engine information…** shows the host engine's version, its vault state and how many sessions run on it. From there you can run the following. Each one ends terminals on that host, so it asks first, listing the sessions that end and counting the local shells that stay open across a restart.

- **Update**: runs `sshc update --yes` on the host. Use it to bring the host up to the client's version after updating the client. If the old engine is still running after the update, it runs `sshc restart --yes` to restart it.
- **Restart**: runs `sshc restart --yes` on the host. The engine restarts under its service when one is registered, otherwise in the background. An older sshc without `sshc restart` runs `sshc service restart --yes`, which restarts only an engine running under the service.
- **Stop**: runs `sshc stop` on the host. To use it again, run `sshc open` or `systemctl --user start sshc` on the host.

After **Update** or **Restart**, a password-protected vault is locked. Unlock it with **Unlock…** in its vault row.

While an action runs, the dialog shows what the host's `sshc` writes as it is written. Leaving the page does not stop the action on the host.

## Requirements and limits

- sshc on the host can be a different version from the client’s as long as both versions handle remote sessions the same way. When they differ, the version line in the engine information dialog also shows the client’s version.
- When a release changes how remote sessions work between machines, update sshc on the host to that release or later too. The release notes of such a release say that hosts need updating. If sshc on the host does not work with the client’s, update the host right from the terminal area. How remote sessions work between machines is numbered (the remote session compatibility), and the confirmation of an update, on screen and in `sshc update`, says how the update changes the number (it stays 5, or goes from 5 to 6, for example). After an update that changes it, remote sessions with a machine cannot be used until sshc on that machine is updated too.
- The host's SSH server must allow TCP forwarding to its `127.0.0.1` (`AllowTcpForwarding yes` or `local`).
- If the host has no vault yet, create it on the Vault page while the remote session is chosen.
- SSH sessions opened in a remote session can use port forwarding. For Local and Dynamic forwards, the client listens on its `127.0.0.1` and carries each connection to the remote sshc engine. A Remote forward's destination is resolved from the remote sshc engine. These forwards are temporary and cannot be saved to the connection's settings.
- Quick Commands and sending a command to several sessions also work in remote sessions. The snippets are the remote engine's, and the remote engine fills in their variables and secrets. A command is sent only to sessions on the engine being shown (never across engines).
- Path preview and **Open current directory in SFTP** for a session opened in a remote session use the files and connections of the sshc engine that runs the session.
- When a terminal on an engine that is not chosen sends a notification, the **Remote session** button and that engine's row get a mark. Only the client's own engine and the engines it is connected to get marks (sshc does not connect or ask for a password to show one). sshc checks every 15 seconds, so a mark can appear a little late. Choosing that engine clears the mark, and the rows of the sessions that sent notifications get their own unread marks.
- The host must run macOS or Linux.

## How it works

The client's engine opens a single SSH connection to the host and forwards, through it, the terminals' input and output and the operations of the screens that belong to the remote engine.

```mermaid
flowchart TD
  browser["The client's browser"] <--> local["The client's engine<br/>Signing in, the remote session list"]
  local <-- "One SSH connection" --> remote["The host's engine<br/>Connections, SFTP, Vault, Settings, Snippets, Sync and more"]
  remote <--> shell["Terminals"]
```

- Both machines listen on `127.0.0.1` only.
- It signs in to the host's engine the way that host's own `sshc` command does, without adding a browser registration there.
