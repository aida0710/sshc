---
title: Connections and groups
description: Search, organize, and edit a large SSH inventory.
---

# Connections and groups

![Three-column connection management](/images/connections-management.png)

Connections uses a group tree, a host list, and a detail pane. Drag the column dividers, or focus one and use the arrow keys (Shift for larger steps, Home for the minimum, End for the maximum), to change the widths; they are kept in the preset. Narrow screens show one level at a time and respect browser or Android back navigation.

## Find a connection

The selector above the list orders connections by **Name** (the default) or in **Configured order** (the order the configuration files list them). **All** and **Ungrouped** in the group column filter them too.

The search keeps the connections where any of these contains what you typed, in any case:

- the connection name, group or tags
- HostName, User, or the `user@host:port` shown
- the path of the file that defines it, or its Host patterns

Command search (`Ctrl/Cmd+K`) searches hosts, remote files, Snippets, and settings across the app. It finds hosts by the same fields as the search box above, except tags. A host result menu opens its details directly. Type `user@host[:port]` to connect without saving, or to save it as a connection and connect.

## Home

Home Quick Connect prioritizes recently connected hosts, then sorts unused entries by name. Panel/list preference is saved in the browser.

- Connect: double-click a card with a mouse, or tap it once on a touch screen. **Connect** in the card's **…** connects too.
- Open its settings: **Open connection settings** in the card's **…** opens that connection in Connections.
- Narrow the list: the group buttons and the search narrow the connections shown.

Below them, Home shows **Needs attention** only when something needs fixing. It counts errors and warnings only.

| Notice | Opens |
|---|---|
| The SSH configuration files have 〈count〉 problem(s). | **Open SSH Config** |
| 〈count〉 notice(s) about connections or group folders need fixing. | **Open Connections** |
| 〈count〉 change(s) stopped partway. | **Recover changes** |

On the page that **Open Connections** opens, the notices are folded into **Warnings (N)** and **Folder checks: N**. On a computer, Warnings is on the right and Folder checks is above the group column. On a phone, both are above the list of connections.

The **Sync** line under it sums up synchronization in one line ("Remote sync is not configured.", "Last synced 〈time〉 · 〈count〉 files", and so on). **Open sync** opens [Sync](/en/features/sync).

## Groups

Groups are folders: a group's connections live in `~/.ssh/connections/<group>/` and its keys in `~/.ssh/keys/<group>/`. Create one with New group at the top of the group column, and use the … next to a group for Connect all, New group inside, Rename, Edit, Move up, Move down, Hide in Connections, and Delete…. On a computer, right-clicking a group opens the same menu. Deleting a group asks where its connections go; when a file of the same name is already there, it names that file and stops, and files with nothing in them are deleted instead of moved. Drag groups to nest them. Changes update the managed `Include` structure.

Move up and Move down change the order of groups at the same level. Hide in Connections works on a group with no connections directly in it. **Show hidden groups (〈count〉)** below the list brings hidden groups into view, and **Close hidden groups** hides them again. While shown they carry a **Hidden** mark, and **Stop hiding** in their **…** menu restores them.

Selecting a group while no connection is open shows the group's editor on the right. Folders lists the files in the group's folder with their connections, its keys, and the `Include` line in `~/.ssh/config` that reads the folder. User, Port, SSH private key, and Connect through become defaults for the connections in that group; a value set on a connection itself wins. Connect through lists the saved connections; to go through a host that is not saved, choose **Other (type it)** and write it. Changes in the group's editor are written only once they are saved from the bar at the bottom of the screen (the same bar as [saving settings](/en/reference/settings#saving-settings)).

When a folder under `~/.ssh/connections/` has no `Include` line, or a group's folder is missing, Folder checks appears above the group column. Make it a group turns a folder without an `Include` line into a group.

In a window narrower than 1280px and on a phone, the group button above the list opens the group list with the same … menus. On a computer Folder checks appears above that group list; on a phone it appears above the list of connections.

In a window narrower than 1280px, the group list appears while you drag a connection or a group's heading in the list. It appears over the navigation, or at the right edge of the window when the navigation is hidden; drop on a group there to move what you are dragging. A group with no connections has no heading in the list, so drag it onto another group inside the list that the group button opens. A phone has no dragging, so use Move to group… to move a connection there.

New group in the form for a new connection creates a top-level group without losing what you have typed.

## Act on several connections

Shift-click chooses a range in the list; Ctrl-click (⌘-click on a Mac) adds or removes one connection. With two or more chosen, a bar above the list connects to them all, moves them to a group or deletes them, and dragging any chosen connection onto a group moves them all. Escape clears the choice.

On narrow screens, press Select above the list or long-press a connection, then use the bar at the bottom.

**Connect all** opens the chosen connections as sessions one at a time, from the top of the list down, and shows the first one opened. **Connect all** in a group's **…** opens the connections of that group and the groups inside it the same way.

- The sessions go into the **Main** workspace.
- Connections with the same name are opened once.
- It cannot be pressed when there are more connections than sessions the engine can still open (up to the maximum sessions in Settings).
- Connections that could not be opened are listed together in the sidebar, by reason.

A move or delete of several connections is saved as one change. If any of the affected files changed elsewhere, nothing is written.

## Undo a deletion

After you delete a connection, a group or an SSH Config file, a notice with **Undo** appears, whether or not you confirmed the deletion (at the bottom of the screen on a computer, at the top on a phone). **Move to trash** in SSH Keys does the same.

- **Undo** puts back every file the deletion changed, as it was before. The sshc settings of the connections (tags, colour and so on), a group's folder and `Include` line, and key passphrases come back too.
- The time to undo is 30 seconds by default. Choose off or 10 seconds to 5 minutes under **Settings → Sessions → Time to undo**, the same setting as for closed sessions. When it is off, no notice appears.
- Only the latest deletion has a notice. Deleting again replaces the earlier notice.
- If a file the deletion changed has changed since, nothing is written and the notice says it cannot be undone. You can still restore files one by one from **History**.
- If the undo puts back a file you are editing in **SSH Config**, your edit is kept and applied to the restored contents. When the restored lines overlap or touch the ones you edited, the edit is not applied and both changes are shown.
- Switching to another remote session removes the notice.

## Create, duplicate, and rename

Leave **Connection name** empty on a new connection to take it from the host name (`10.0.0.5` becomes `10-0-0-5`, `web.example.com` becomes `web`), with a number added if that name is taken. **Connect through** chooses the jump host and **VPN** the VPN profile. A group whose defaults name one passes it on by default; **None (connect directly)** opts out.

Aliases are unique. Create, duplicate, and rename operations are rejected before writing if the target alias already exists. `local`, `media` and `media-tickets` cannot be connection names: sshc uses them inside SFTP. A connection with one of these names that is written in a configuration file by hand still connects over SSH, but SFTP and the path preview of the terminal cannot open its files. Rename it in Connections.

## Connections used as jump hosts

When other connections go through a connection with `ProxyJump`, renaming and deleting it work like this:

- Rename: the same save rewrites the name in every `ProxyJump` of the configuration files. The preview before saving lists those files too.
- Delete: the confirmation lists the connections that go through it. Once it is deleted, they cannot connect through it.
- **Connect through**, under **Basic** and on a new connection, lists the saved connections. To go through several jump hosts, or a host that is not saved, choose **Other (type it)** and write it. A name that is not a saved connection gets the note "〈name〉 is not a saved connection. ssh connects to it as a host name." Names with a dot (DNS names and IP addresses) do not.

## Settings without a connection

Deleting a Host block in SSH Config or with another tool leaves behind sshc's own settings for that connection, such as tags or a colour. Deleting a connection from Connections deletes its settings with it, so nothing is left. When **Settings without a connection** appears on the right of Connections, choose one of these. On a phone, press **Settings without a connection: N** above the list of connections to choose:

- **Re-associate 〈name〉**: attach the settings to another connection, such as the one you renamed it to. If that connection already has settings of its own, remove those first or discard these.
- **Discard 〈name〉 settings**: remove the settings left behind.

Quick Connect is the fast launch surface; Connections is the inventory and editing surface. Its item menu links to the full connection details.
