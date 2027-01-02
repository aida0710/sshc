---
title: Quick Commands and Snippets
description: Save, preview, and send commands to one session or a workspace.
---

# Quick Commands and Snippets

Open Quick Commands from the terminal overflow menu to insert, run, or copy a saved Snippet in the current pane. Choosing a Snippet in the command search (`Ctrl/Cmd+K`) while a terminal is shown opens Quick Commands with that Snippet selected. A Snippet without variables shows its text and can be inserted right away; running one always comes after a preview.

![Terminal Quick Commands menu](/images/terminal-actions.png)

Create named commands and variables under Menu → Snippets. Secret variables are handled separately and the library is encrypted with the vault master key. Changes to a snippet are saved from the bar at the bottom of the screen (the same bar as [saving settings](/en/reference/settings#saving-settings)).

Quick Commands can add a Snippet too: choose **Add snippet**, enter a name and a command, and choose **Save snippet**. Text selected in the terminal before Quick Commands is opened becomes the command, to be edited before it is saved. A `{{name}}` in the command becomes a string variable. To change a Snippet's description or the types of its variables, select it in Quick Commands and choose **Edit in Snippets**.

Execution has a preview step showing targets, expanded commands, and required inputs. If the terminal process changes after preview, sshc refuses to send to the replacement process.

Under Menu → Snippets, "Connection startup" assigns one Snippet per host. On the first connection and on every automatic reconnection, sshc sends the command and Enter only after authentication and the remote shell have started; it never writes to an authentication prompt. Variable values, secret ones included, are stored encrypted with the assignment, and because the expanded value is typed on every connection it may remain in the remote shell history, TTY echo, or scrollback.

Choosing **Steps** as a Snippet's **Kind** lists steps that wait for the shell's output before they type, for hosts that ask a question before the next input, such as a sudo password or a network device's enable. A Snippet of steps is used only for connection startup; it is not offered to run on several hosts or to send to a terminal.

| Field | What it does |
|---|---|
| **Wait for** | Waits until this text appears in the shell's output. Empty sends at once. The output is matched without colours and other control sequences, as plain text rather than a regular expression |
| **Send** | The text typed. It may use variables, secret ones included |
| **Enter** | Presses Enter after the text |
| **Optional** | When the text does not appear, the step is passed over and the next one runs |

- Only the shell's output after authentication is watched. sshc's own authentication prompts and `[sshc]` lines are never answered.
- Once a step has typed, output from before it does not answer the next step.
- If a step's text does not appear within **Wait at most** (10 seconds by default, at most 300), the steps stop there and the terminal says so in an `[sshc]` line. An optional step is passed over instead.
- Every automatic reconnection starts the steps again from the first.

An assignment is bound to the destination and authentication settings it resolved to at that time: host name, user, port, jump hosts, ProxyCommand, ForwardAgent, the VPN profile attached to the connection, and so on. If any of these change after the assignment, sshc stops sending the Snippet to that host so that secret values do not reach a different machine. The terminal says that the Snippet was not sent, and "Connection startup" on the Snippets screen lists the hosts whose assignment stopped. Check the destination and assign it again. If you delete or rename a host by editing the configuration file directly, its assignment appears under "Hosts not in the list", where Clear removes it.

For the VPN profile, the assignment stops in these cases, because the same address can be a different machine on the network of another VPN:

- A VPN profile is attached to the connection, detached from it, or replaced with another profile.
- The VPN profile attached to the connection is deleted. Attaching a profile recreated under the same name does not bring the assignment back, even when the profile was detached from the connection before it was deleted; assign it again.

Renaming or editing the VPN profile keeps the assignment working.

Assignments made by an earlier version, which did not record the destination, are stopped in the same way. Saving a connection on the Connections screen so that its saved password or one-time password works on the new route does not move a startup snippet assignment.

The Snippets screen can also run one Snippet against several hosts as non-interactive SSH executions. Search the connections by name and choose all that match with **Select matches**. It previews the expanded command and the resolved targets before starting and reports the result per host. One run takes up to 64 targets and executes 4 at a time. These executions use their own connections and do not inherit the working directory or shell state of an open pane.

**Send a command…** in a sidebar workspace's **…** menu sends an ad-hoc command or Snippet to the connected sessions of that workspace, SSH and local shells alike. It previews the command and the targets before writing the command and Enter to each session; sessions that are not connected are skipped.

::: warning Secrets
The normal preview replaces secret variables with `[secret]`. After confirmation, sshc writes the expanded value to the PTY. It may remain in remote shell history, TTY echo, or scrollback, so verify the targets and command before sending it.
:::
