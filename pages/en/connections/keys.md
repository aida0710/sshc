---
title: Keys and known hosts
description: Generate, organise, edit, and register SSH keys; inspect server identities.
---

# Keys and known hosts

The Keys screen shows private and public keys under `~/.ssh`, with fingerprints, algorithms, and paths. It supports generation, rename, moving between groups, passphrase editing, public-key copy, and ssh-agent loading. To bring in an existing key, place the file under `~/.ssh` (or `~/.ssh/keys/<group>/`); the screen lists it on the next scan.

Keys generated with a group selected are saved under `~/.ssh/keys/<group>/`; without a group they go directly under `~/.ssh`. Moving a key into a group relocates it the same way. When `IdentityFile` points to a missing path, the connection skips that key and tries the other keys and methods. If authentication fails, the terminal names the key that was not found.

**Algorithm** sets the kind of key to generate. The default is `ECDSA 384` (the NIST P-384 curve), the same as `ssh-keygen` in OpenSSH 10.7. You can also choose Ed25519, RSA, or ECDSA in another size. If a server does not support this kind of key, choose one it does support.

### Turn a key folder into a group

A folder you made yourself under `~/.ssh/keys/` also appears in the group list once it holds a key. Until it is a group, keys cannot be moved into it. **Make it a group** under the folder's name creates a group of the same name, and the folder becomes a destination for keys.

- On a narrow screen such as a phone, choose the folder in the group select; **Make it a group** appears below it.
- This adds `~/.ssh/connections/<folder>/` and the `Include` line that reads it. The key files stay where they are.
- For a nested folder such as `work/ci`, the parent group `work` is created too if it does not exist.
- A folder whose name a group cannot have shows **Cannot be a group** instead. Open it to see why, such as a character that cannot be used or a group that already has the name.

### Trash

**Move to trash** in a key's "…" menu moves the key into `~/.ssh/sshc/trash/` instead of deleting it. Files that belong to the same key, such as its public key and certificate, move with it. Before the move, sshc shows the configuration lines that reference the key. Those `IdentityFile` lines stay, so those connections no longer find the key and ssh tries other authentication methods. Right after the move, **Undo** in the notice puts the key back where it was ([Undo a deletion](/en/connections/manage#undo-a-deletion)).

**Trash** in the group list restores a moved key to where it was, or deletes it permanently. A key cannot be restored while a file of the same name is in its old place. Keys in the trash are never removed automatically; those older than 30 days are marked as such.

### How a connection reads IdentityFile

When connecting, sshc expands each `IdentityFile` value by the same rules as OpenSSH before opening the key:

- A leading `~` or `~/` becomes the home directory.
- `${NAME}`, such as `${HOME}`, becomes the value of that environment variable in the sshc engine.
- Tokens such as `%h` (target host name), `%r` (remote user), `%p` (port), `%n` (alias), `%d` (home directory) and `%C` (hash of `%l%h%p%r%j`) are expanded for each target.

sshc does not use a key whose `IdentityFile` has one of these forms. The connection goes on and tries the other keys and methods.

- A relative path such as `id_work`. OpenSSH opens it from the directory `ssh` was started in, and an sshc connection has no such directory. Write it as `~/.ssh/id_work` instead.
- Another user's home directory, such as `~other/.ssh/id_work`.
- A token sshc does not expand, such as `%T`.
- `${NAME}` naming a variable that is not set.

With **Settings → Sessions → Connection log** at **Keys, hops and timings (-vv)** or above, the connection log lists each such key and the reason as a setting that is not applied. `sshc info <alias>` shows a `notice identityfile` row.

### The order in which keys are tried

Public key authentication tries keys in this order, and each key only once:

1. Keys that `IdentityFile` names, in the order they are written
2. The other keys in ssh-agent (skipped with `IdentitiesOnly yes`)

OpenSSH's `ssh` tries a key that `IdentityFile` names last when ssh-agent does not hold it. sshc tries the keys you name first, even with many keys in ssh-agent.

sshc asks for a passphrase only for a key the server accepts, and never for a key that ssh-agent holds.

- When only ssh-agent holds the private key, point `IdentityFile` at the public key file, such as `~/.ssh/id_work.pub`.
- A key on a security key (`ed25519-sk`, `ecdsa-sk`) works once you add it to ssh-agent with `ssh-add`. sshc does not use it straight from the key file.
- When other users have permissions on a private key file (`0644`, for example), sshc prints a one-line warning in the terminal as it connects. Give the file back to yourself only, as in `chmod 600 ~/.ssh/id_work`; OpenSSH's `ssh` refuses a key with such permissions. Windows shows no warning.
- A certificate beside a key, such as `id_work-cert.pub`, is used only after you add the private key to ssh-agent with `ssh-add`. A certificate that was not used is named when authentication fails, and in the connection log at **Keys, hops and timings (-vv)** or above.
- With many keys in ssh-agent, a server may disconnect with `Too many authentication failures` before the right one is tried. Name that key in `IdentityFile` to have it tried first. Adding `IdentitiesOnly yes` limits the attempt to the keys you name.

::: warning
Encrypted sync does not pick only the keys referenced by `IdentityFile`: every regular file under `~/.ssh` that is not excluded is included. The private keys in scope are encrypted on this device together with the rest of the snapshot before upload. Check the actual scope under **Sync → Synced files** or in `.sshcignore`.
:::

## Install a public key

Under **Install Key on Server**, pick one public key from `~/.ssh` and add it to the `authorized_keys` of one or more hosts. Before connecting, sshc shows the public key, the login user, and the destination file for each host, and resolves only those targets, so warnings from an unrelated alias-specific `ProxyCommand` are not mixed into the operation.

## Known hosts

Sort by host, algorithm, fingerprint, and other columns. Unknown keys require confirmation; changed keys are never overwritten automatically. To check a key before connecting, enter a host name or `host:port` and press **Scan**.

A `@revoked` line is marked “revoked” and a `@cert-authority` line “certificate authority”. Revoked lines are not counted in “Trusted entries”.

::: warning
Do not delete the previous entry until you have independently confirmed why the server fingerprint changed.
:::
