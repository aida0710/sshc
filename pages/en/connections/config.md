---
title: OpenSSH configuration
description: Inspect and edit ~/.ssh/config, Include, and Match without hiding the source files.
---

# OpenSSH configuration

sshc treats `~/.ssh/config` as the source of truth. It follows `Include` files and exposes concrete `Host` aliases as connections.

## Config Editor

The file box, and the box of **Edit as text** for a connection, are the same editor as SFTP's (Monaco):

- Directives, values and comments are coloured.
- `Ctrl+Space` at the start of a line offers directive names.
- Lines with a problem found when the configuration was read, such as a directive OpenSSH does not know, are marked; hovering the mark shows what the problem is.
- `Tab` indents. To move the focus out of the editor with `Tab`, switch what it does with `Ctrl+M` (`Ctrl+Shift+M` on macOS).

The editor shows loaded files and their Include relationships. A changed file is saved from the same bar at the bottom of the screen. UTF-8 text is written to a temporary file before replacement. Outside sshc-managed group markers, comments, blank lines, directive order, and unrelated blocks are preserved whenever possible. Do not edit the region between the line starting with `# >>> sshc groups` and `# <<< sshc groups` directly: its contents are replaced on the next save.

### Files and directories

**Create file** in the heading creates a new configuration file inside `~/.ssh`. To have OpenSSH read it, reference it from an `Include` in `~/.ssh/config`. The "…" menu in the heading of an open file offers:

- **Rename file**: also rewrites the `Include` lines that name this file directly. Wildcard patterns are left alone, with a warning when the new path no longer matches them.
- **Create directory**: creates a directory inside `~/.ssh`. Manage group folders from the group list in Connections.
- **Delete file**: also removes the `Include` lines that name this file directly and the sshc settings (tags, colour and so on) of the connections in the file. A backup is kept, so the file can be restored from History together with those settings. Right after the deletion, **Undo** in the notice also brings it back ([Undo a deletion](/en/connections/manage#undo-a-deletion)).
- **Delete directory**: only an empty directory can be deleted.

Renaming and deleting wait until unsaved edits are saved. Paths outside `~/.ssh` are refused.

## Four connection tabs

- **Basic**: host, user, port, the jump host (ProxyJump), VPN, authentication
- **Advanced**: port forwarding and the other directives
- **Display & terminal**: colour, OS icon, tags, display order, the terminal's palette and encoding, and the other sshc-only behavior
- **Resolved values**: effective values, sources, warnings

Changing a value on a tab brings up a bar at the bottom of the screen with **Discard changes** and **Save**; nothing is written to the config file until it is saved (the same bar as [saving settings](/en/reference/settings#saving-settings)). Clearing a value removes its connection-specific directive and restores OpenSSH inheritance. Renaming, moving to a group, duplicating, the comment, the storage file, deleting, and **Edit as text** for the raw Host block are in the **…** at the top of the connection.

```sh
sshc info <alias>
sshc info <alias> --json
```

This uses the connection resolver without connecting. It never prints passwords, passphrases, `SetEnv` values, or the body of `ProxyCommand`.
