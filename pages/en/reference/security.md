---
title: Security
description: Local boundaries, vault encryption, VPN, host keys, sync, Telnet and updates.
---

# Security

## Local application

The engine serves its Web UI and API on a loopback address. UI URLs are issued on demand rather than logged at startup for long-term reuse. If the saved port is unavailable and the engine moves to another port, sshc revokes previous browser registrations and requires enrolment against the current engine.

On Linux, other OS users on the same machine can read the one-time registration URL that `sshc` passes to the browser, so the engine accepts a registration only from a connection owned by the same OS user or root. It checks the same way when a registered browser signs in again after the engine restarts.

On Windows, sshc uses the OpenSSH agent pipe (`\\.\pipe\openssh-ssh-agent`) only when it was created by LocalSystem, Administrators or the current user, so another user who creates a pipe with that name while the ssh-agent service is stopped receives neither keys added from the SSH Keys screen nor authentication requests.

On macOS and Linux, sshc uses the ssh-agent socket named by `SSH_AUTH_SOCK` only when the process listening on it runs as the current user or root, so another user on the same machine who recreates the socket of a finished `ssh -A` session at the same path receives neither keys added from the SSH Keys screen nor authentication requests.

As in OpenSSH, hosts configured with `IdentityAgent none` use no ssh-agent for public key authentication or agent forwarding, and hosts that name a socket with `IdentityAgent` use that ssh-agent.

A process running as the same OS user is assumed to have access to that user's SSH files already.

## Remote sshc engines

The relay of `sshc open <alias>` and remote sessions reach an engine on an SSH host through the SSH connection.

- Each time it opens a connection to the remote engine, the local engine checks with the secret in the remote `~/.ssh/sshc/cli` that the other side is that engine before it sends a browser request or credentials. If the remote engine restarts on another port and another OS user on the remote host listens on the old port, neither the cookie nor the vault password reaches that program.
- If the check fails, nothing but the check is sent and an error is shown. A remote session reads the remote `~/.ssh/sshc/cli` again and reconnects once. For the relay in another tab, run `sshc open <alias>` again.
- With a remote session, headers such as cookies returned by the remote engine are not passed to the UI of the client (the machine that shows the screen), so the remote engine cannot overwrite or clear the client's sign-in.
- Terminal input and output of a remote session is forwarded only while you are signed in to the client's UI and the client's vault is unlocked. Locking the client's vault while it is being forwarded cuts the forwarding.

## Vault

The vault key encrypts:

- account passwords, key passphrases and TOTP setup keys used for SSH connections
- VPN profile secrets (WireGuard and OpenVPN configuration files, which contain keys, VPN passwords, IPsec pre-shared keys, and the TOTP secret for OpenConnect's second factor)
- snippets, sync settings and backups

With password protection, that key is derived from the master password.

- At least four characters are required, with no character-class restrictions. Protection against copied local files depends on password strength.
- Passwords are not accepted through command-line arguments or environment variables.
- Automatic locking defaults to 12 hours and can be configured in Settings.
- The vault is locked automatically even when no page is open. On some operating systems, time the machine spends asleep is not counted.
- Changing the master password signs out every browser except the one that changed it. A browser that was signed in before the change cannot use the vault after it.
- Locking the vault cuts the input and output of every open terminal, including the ones open in another browser or tab. The terminal sessions and their SSH connections keep running, and after you unlock the vault the same sessions continue where they were.

The sync record (`sshc/sync-state.json`) stores the last synchronized vault and snippet contents only as hashes keyed with the vault key, so it cannot be used to check guesses about those contents. After an update from an earlier release, sshc rewrites the record into this form the first time the vault is unlocked (at engine start for a vault without a password).

Without a password, a random unlock secret is stored on the device and the vault opens automatically at startup. Idle locking does not apply. This does not protect against someone who can read both the device secret and ciphertext. The device secret is excluded from sync; remote data keeps using an independent encryption key.

## VPN

[Per-connection VPN](/en/features/vpn) starts one Docker container per VPN profile and connects to the VPN inside it. Check the following before using it.

- Anyone who can drive Docker generally holds strong privileges on the client. Using VPN requires the OS user that runs sshc to be able to drive Docker.
- The container receives only the VPN settings and secrets and the target's address and port. Secrets never appear in command arguments or environment variables; they are written through standard input to an in-memory file (tmpfs) inside the container and disappear when the container stops. For OpenConnect's second factor, only the generated code is passed, never the TOTP secret.
- Settings that are not secrets, such as the type, VPN server and DNS inside the VPN, are stored outside the vault without encryption so that the list can show them while the vault is locked.
- No SSH private key, account password or vault key reaches the container. The SSH handshake, authentication and host-key checks run in the engine on the client.
- Neither `--privileged` nor `--network host` is used. The devices and capabilities given to the container depend on the type; see [Per-connection VPN](/en/features/vpn).
- Traffic to a target is fail closed. The container rejects packets to the target that would leave through anything but the tunnel, so while the VPN is disconnected nothing reaches the target over Docker's ordinary network.
- The VPN screen's logs and `sshc vpn logs` replace stored secrets with `[REDACTED]`.

## Change history and backups

When sshc saves a change, it keeps the previous files as backups in `~/.ssh/sshc/backups/` and a record of the change in `~/.ssh/sshc/history/`. **History** can restore the earlier contents. Passwords removed from the vault and private keys from before a change also remain in these backups, encrypted.

sshc keeps the backups and records of changes that are within all of these limits:

- the newest 200 changes
- no older than 90 days
- 512 backup files in total, counted from the newest change. This limit is reached when changes that rewrite many files at once, such as receiving a sync or deleting a folder, follow one another. The newest change is kept even if its backups alone exceed 512 files.

The backups and records of changes outside these limits are deleted automatically the next time a change is saved or the engine starts. The backups and record of an interrupted change are kept until it is completed or rolled back, or its record is discarded. Discarding the record deletes the backups of that change right away. If a change interrupted more than 90 days ago is completed, its backups and record are deleted the next time a change is saved or the engine starts.

## SSH host keys

Host keys are checked against every file in `UserKnownHostsFile` and `GlobalKnownHostsFile`, as OpenSSH does. A host with `HostKeyAlias` is looked up under that name. When the configuration names no file, these are used:

- `UserKnownHostsFile`: `~/.ssh/known_hosts` and `~/.ssh/known_hosts2`
- `GlobalKnownHostsFile`: `/etc/ssh/ssh_known_hosts` and `/etc/ssh/ssh_known_hosts2` on macOS and Linux, `%ProgramData%\ssh\ssh_known_hosts` and `%ProgramData%\ssh\ssh_known_hosts2` on Windows

In an interactive terminal an unknown host key is saved after you confirm it; hosts configured with `StrictHostKeyChecking no` or `accept-new` save it without confirmation, as OpenSSH does, and hosts configured with `yes` (or `true`) do not save it and do not connect. The key is saved to the first `UserKnownHostsFile`. sshc saves only to files inside `~/.ssh`, and does not save the key when that file is `/dev/null` or `none`. For hosts configured with `HashKnownHosts yes`, the host name is saved hashed, as OpenSSH does. sshc does not run `KnownHostsCommand`, so hosts that set it are asked about even with `StrictHostKeyChecking no` or `accept-new`. As in OpenSSH, a key listed in the `RevokedHostKeys` file is refused even if known_hosts has it. sshc reads a file with one public key per line and a KRL made with `ssh-keygen -k`, and does not connect when the file is missing or cannot be read.

When `UserKnownHostsFile` names another file outside `~/.ssh` and `StrictHostKeyChecking` is `no` or `accept-new`, sshc does not connect to a host whose key is not saved yet; hosts already saved in that file still connect. To add the key, set `UserKnownHostsFile` to a file inside `~/.ssh`, or connect to the host once with `ssh`. When you are asked to confirm the key, sshc connects without saving it and asks again on the next connection.

When the file to save to, such as `~/.ssh/known_hosts`, is a symbolic link, sshc does not write through the link, so a new host does not connect. Hosts already saved still connect. To add a new host's key, connect to the host once with `ssh`. When `~/.ssh` itself is a symbolic link, keys are saved in the folder it points to.

Non-interactive SSH, SFTP and public-key installation require known keys for the final host and every ProxyJump hop.

The Known Hosts screen lists and deletes only the entries in `~/.ssh/known_hosts`. Keys in `~/.ssh/known_hosts2`, in other files named by `UserKnownHostsFile` and in `GlobalKnownHostsFile` are not shown there. When `~/.ssh/known_hosts` is a symbolic link, the Known Hosts screen does not list it.

### When a saved key changed

A key that differs from the saved one is rejected regardless of `StrictHostKeyChecking`. After sshc stops the connection, it shows the fingerprints of the saved key and the key offered now. Remove the saved key and reconnect only when you know why the key changed, such as a rebuilt server.

| Where | How the keys are shown | How to remove the saved key |
|---|---|---|
| Terminal and SFTP | A card opens by itself; after you close it, open it with **Review key** | **Remove old key and reconnect** |
| Terminal on a phone | Open the card with **Review key** | **Remove old key and reconnect** |
| `sshc ssh` | In the terminal | Type `yes` |

Only the lines of `~/.ssh/known_hosts` shown to you are removed. When a saved key is in another file, sshc names the file and the line, so edit that file directly.

The next connection treats the new key as an unknown host key. Hosts configured with `StrictHostKeyChecking no` or `accept-new` save it and connect without confirmation; hosts configured with `yes` do not connect until you add it.

## ProxyCommand

When SSH configuration contains `ProxyCommand`, sshc runs that command locally while connecting. Treat the SSH configuration and any included files as executable configuration. Use only files that you have inspected and trust.

On macOS and Linux, as in OpenSSH, sshc does not read `~/.ssh/config` or an included file that is owned by someone other than you or root, or that the group or other users can write. The SSH Config screen shows it as a file that cannot be read; fix it with `chmod go-w <file>`.

## Sync

Sync is end-to-end encrypted (E2EE): only devices configured with the same encryption key can decrypt it. Encryption uses AES-256-GCM, with the cipher key derived from the sync encryption key by Argon2id. Connection settings, Vault credentials, Snippets, and the SSH keys in scope are encrypted on this device with a dedicated sync encryption key before upload; the storage provider and anyone holding the S3 credentials cannot read them in plaintext. The bucket name, S3 object names, object sizes, and modification times are not encrypted.

Anyone with the ciphertext can try guessing the encryption key offline. Use the random key sshc generates rather than a short typed string.

### Exported sync settings

The file and QR code made by Export settings hold the endpoint, bucket, path in the bucket, region, and the S3 access key ID and secret access key. They are encrypted with the encryption key in the same way as a snapshot (AES-256-GCM and Argon2id). The encryption key is not in them. This encrypted form is the only way the S3 credentials leave the sshc engine.

Anyone who obtains the file or the QR code can try guessing the encryption key offline, as with a snapshot's ciphertext, and a guessed key also reveals the S3 credentials. When you chose the encryption key yourself, the export screen shows a warning. Delete the exported file once the new device has it.

The Android app uses the camera only while it is scanning a QR code. The video is neither stored nor sent anywhere.

### What remains after replacing the sync key

Replacing the sync key re-encrypts only the latest snapshot with the new key. The history already in the bucket stays encrypted with the previous key: sshc can no longer read it, but anyone who knows the previous key still can. Snapshots pushed after the replacement are encrypted with the new key.

### If the sync key or the S3 credentials may have leaked

Replacing the sync key alone does not protect the history. Take these steps in order:

1. Replace the sync key under Manage sync settings.
2. Issue a new S3 access key, disable the old one, and save the new one in the sync settings.
3. Change the SSH keys and passwords that the snapshots contained on the servers that use them.
4. If needed, delete the older history under `snapshots/` in the bucket path. If the bucket keeps object versions, delete the older versions too.

sshc has no command to delete older history. Delete it with the S3 console or tools. History that someone has already downloaded stays exposed even after it is deleted from the bucket.

## Terminal data

Scrollback stays in memory and is not persisted or synced. OSC 52 clipboard access is configurable. An OSC 8 link whose text is a different address from where it goes shows the real destination before opening, even on Ctrl-click (⌘-click on a Mac). Images are checked for their pixel count and inflated size before they are decoded, and an image past the limits is not shown, so output cannot exhaust the browser's memory. A secret sent to a remote shell can still reach remote history, TTY echo or terminal output.

## Telnet

Telnet neither encrypts traffic nor authenticates the server. sshc warns before connecting but cannot secure the protocol. Use it only behind another trusted network boundary when credentials are involved.

## SFTP

sshc does not trust the file names and attributes that an SFTP server returns. In case you connect to a malicious or compromised server, it handles them as follows.

- When saving to the client, sshc checks every name the server returned. If a name would point outside the destination folder, such as one containing `\` or `..`, the transfer fails before it starts.
- When downloading a folder as a ZIP file, sshc writes only the read, write and execute permissions of each file. It does not write the setuid, setgid or sticky bits.
- sshc reads at most 100,000 entries from a single folder listing. If the server never ends the listing, sshc stops reading at that limit and reports an error.

## Updates

`sshc update` and the web UI update an installation made by `install.sh` or `install.ps1` with the same installer from the latest stable release tag. The installer runs only when its SHA-256 matches the entry in `checksums.txt` of the same GitHub Release, so a script placed on the tag without going through the release workflow is never run.

When the update is started from the web UI, the installer's standard output and standard error, followed by the steps of restarting the engine, are written to `~/.ssh/sshc/web-update.log` (`%USERPROFILE%\.ssh\sshc\web-update.log` on Windows) and shown on About sshc.

- At most 256 KiB is recorded for one update; anything after that is not recorded.
- Starting the next update replaces the previous record.
- The file is readable only by you and is excluded from encrypted sync.
- In the web UI, only a signed-in browser can read it, including while the vault is locked after the restart.
- sshc passes no tokens or passwords to the installer. The output is recorded as written, without masking.
