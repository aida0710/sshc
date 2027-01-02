---
title: OpenSSH configuration
description: Inspect and edit ~/.ssh/config, Include, and Match without hiding the source files.
---

# OpenSSH configuration

sshc treats `~/.ssh/config` as the source of truth. It follows `Include` files and exposes concrete `Host` aliases as connections.

`${VARIABLE}` in the path of an `Include` is replaced with the value from the environment the sshc engine started in. An engine started automatically may not have the variables that `.bashrc` or `.zshrc` set. When a variable is not set, sshc does not read that file and lists the variable as a problem with the configuration.

## Config Editor

The file box, and the box of **Edit as text** for a connection, are the same editor as SFTP's (Monaco):

- Directives, values and comments are coloured.
- `Ctrl+Space` at the start of a line offers directive names.
- Lines with a problem found when the configuration was read, such as a directive OpenSSH does not know or a `Port` that is not a number, are marked; hovering the mark shows what the problem is.
- `Tab` indents. To move the focus out of the editor with `Tab`, switch what it does with `Ctrl+M` (`Ctrl+Shift+M` on macOS).

The editor shows loaded files and their Include relationships. A changed file is saved from the same bar at the bottom of the screen. UTF-8 text is written to a temporary file before replacement. Outside sshc-managed group markers, comments, blank lines, directive order, and unrelated blocks are preserved whenever possible. Do not edit the region between the line starting with `# >>> sshc groups` and `# <<< sshc groups` directly: its contents are replaced on the next save.

### Files and directories

**Create file** in the heading creates a new configuration file inside `~/.ssh`. A path such as `conf.d/30-lab.conf` also creates the directories that do not exist yet. To have OpenSSH read it, reference it from an `Include` in `~/.ssh/config`. If the name ends in `.conf`, the file is listed even before it is included, and **Add to Include** is available for it.

Files that no `Include` reads are listed under **Files not included** in the file list, and open for editing like any other configuration file. Only files whose names end in `.conf` are listed. When sshc cannot follow an `Include`, such as one with `%h` in its path, a file that OpenSSH does read can appear here too. Check your `Include` lines before you rename or delete it.

The "…" menu in the heading of an open file offers:

- **Add to Include**: shown for an open file that no `Include` reads. Check the change to `~/.ssh/config`, then press **Save** to add an `Include` line that reads this file.
  - The line goes below the existing `Include` lines and above the first `Host` or `Match`. If this file has a connection with the same name as one written in `~/.ssh/config`, or a `Host *`, the values in this file take precedence.
  - A file with a syntax error, such as an unclosed quotation mark, cannot be added until it is fixed and saved.
  - Files under `connections/` are not offered this, because the `Include` lines of the groups read them: use **Make it a group** in **Folder checks** on the Connections screen ([Groups](/en/connections/manage#groups)).
- **Rename file**: also rewrites the `Include` lines that name this file directly. Wildcard patterns are left alone, with a warning when the new path no longer matches them.
- **Create directory**: creates a directory inside `~/.ssh`. Manage group folders from the group list in Connections.
- **Delete file**: also removes this file from the `Include` lines that name it directly, and the sshc settings (tags, colour and so on) of the connections in the file. A backup is kept, so the file can be restored from History together with those settings. Right after the deletion, **Undo** in the notice also brings it back ([Undo a deletion](/en/connections/manage#undo-a-deletion)).
- **Delete directory**: only an empty directory can be deleted.

Adding to an `Include`, renaming and deleting wait until unsaved edits are saved. Paths outside `~/.ssh` are refused.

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

Settings sshc does not apply, such as `BindAddress` and `Compression`, appear as `notice` lines.

`KexAlgorithms`, `Ciphers`, `MACs` and `HostKeyAlgorithms` are used as written, including algorithms added for old equipment such as `+aes128-cbc`. An algorithm sshc does not have, such as `aes256-cbc` or `ssh-dss`, is left out and reported as a `notice` line. When no usable algorithm remains, sshc does not connect. The reason a setting is not applied, and the names of the algorithms sshc does not have, appear in the connection log when it shows keys, jump hosts and timings (`-vv`) or more.
