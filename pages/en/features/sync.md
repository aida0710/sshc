---
title: Encrypted sync
description: End-to-end encrypted (E2EE) snapshots on S3-compatible object storage you provide.
---

# Encrypted sync

![Sync direction and automatic sync status](/images/sync-desktop-en.png)

Sync is end-to-end encrypted (E2EE). Encryption and decryption happen only on devices configured with the same sync key, and the sync key is never sent to the storage or to the sshc developers.

```mermaid
flowchart TD
  source["Device A<br/>encrypts"] -- "Snapshot" --> bucket["S3-compatible storage"]
  bucket -- "Snapshot" --> other["Device B<br/>decrypts"]
```

sshc does not provide hosted sync storage or retain your sync data. You choose and configure S3-compatible object storage.

| Data | State in the storage |
| --- | --- |
| Connection settings, Vault credentials, Snippets, and the SSH keys in scope | Encrypted on your device as one snapshot before storing it. The storage provider does not receive plaintext |
| The bucket name, S3 object names, object sizes, and modification times | Not encrypted |

## First device

1. Enter the bucket, endpoint and access key.
2. Pass the connection check.
3. Create an encryption key when the target is empty.
4. Copy the key, which is shown only once, and store it in a safe place.

Saving places one snapshot without files in the target. Devices added later are asked for the same encryption key even before this device has synced. Files in `~/.ssh` are sent on the first sync.

## Additional devices

Enter the same bucket path and encryption key. When a remote snapshot already exists, sshc saves the configuration only after the key can decrypt it. Use another path if you intend to create a separate dataset.

A device that is already set up can also hand its settings over, so the endpoint, bucket, and access keys are not typed again.

1. On the device that is set up, open Manage sync settings and choose Export under Export settings. Nothing is typed
2. Scan the QR code with the new device, or choose Save to file and move the file to the new device
3. On the new device, open Sync and choose Scan QR code or Choose file
4. Enter the encryption key and choose Import

The exported file and QR code hold the bucket connection details and the S3 credentials, encrypted with the encryption key. The encryption key itself is not in them. The new device decrypts the settings with the key you enter, and saves them only after the same key also decrypts the snapshot at the target.

Scanning a QR code uses the camera. The Android app asks for the camera permission the first time you scan. Where no camera is available, hand the settings over as a file.

Choose bidirectional, send-only, or receive-only sync.

- Bidirectional sync receives remote updates and sends local changes.
- Send-only checks whether the remote moved before sending, but never applies remote content locally.
- Receive-only applies remote content and never uploads changes from that device.

You can change the direction after setup with Change direction in Sync. The access keys and the encryption key are not entered again, and the record of the last sync is kept. Before a receive-only device starts sending, Sync lists the files the next sync would send.

Receive-only is useful for a secondary read-only device. If its history diverges, review the current remote snapshot and explicitly receive it. This operation does not write to the bucket.

Connection and receive failures distinguish authentication refusal, timeout, DNS, TLS, an incorrect encryption key, unsupported formats and damaged snapshots. An unclassified failure shows a stable diagnostic code for support.

During receive, files are restored from the authoritative remote snapshot with their contents and permissions intact.

- sshc distinguishes regular `0600` files from executable `0700` files, so a permission-only change is synchronized as well.
- Windows has no executable bit, so a Windows machine sends the permissions from the last sync and never turns another machine's `0700` into `0600`. Files created on Windows are sent as `0600`.
- OpenSSH settings that sshc cannot structure, or syntax problems already present in that snapshot, do not make replication fail; inspect them afterward in Connections or Diagnostics.

## Git-like flow

- Review changes previews local and remote differences.
- Push writes conditionally against the remote ETag last acknowledged by this device.
- Pull applies only when the previewed ETag and revision still match.
- Force Push replaces the remote through a confirmation token bound to the configured binding generation, target, and current live ETag.
- Force Pull resolves conflicts and removals in favor of the remote, then applies only the previewed ETag and revision.
- History reads earlier snapshots directly from the bucket.

When automatic sync is enabled, sshc polls the remote once a minute while the Vault is unlocked, without uploading during the check. On bidirectional and send-only devices, local changes made through sshc trigger one push after a five-second quiet period. Another change restarts that five-second delay. Receive-only devices never push.

## Files excluded from sync

![Search and exclude files from synchronization](/images/sync-exclusions-desktop-en.png)

Use Files to sync on the Sync screen to search current files and include or exclude them. The advanced editor manages `.sshcignore` at the root of `~/.ssh` with Gitignore-like patterns. Changes made either way are saved from the bar at the bottom of the screen (the same bar as [saving settings](/en/reference/settings#saving-settings)). These are globs rather than regular expressions: use `*`, `**`, `?`, `!` to re-include a path, and a leading `/` to anchor a rule at the root.

The initial rules exclude common OS metadata, backup files, temporary files, lock files, SSH authorized keys and known host files, and the login environment and initialization script:

```text
# OS metadata files
**/.DS_Store
**/Thumbs.db
**/desktop.ini

# Backup and temporary files
*.bak
*.tmp

# Lock files
*.lock

# ssh config
authorized_keys
authorized_keys2
known_hosts
known_hosts.old
known_hosts2
known_hosts2.old
/environment
/rc
```

`/environment` and `/rc` match only at the root of `.ssh`; files with the same names in subdirectories are not excluded.

These defaults apply when `.sshcignore` has not been saved. Existing saved exclusion rules are preserved.

Once saved, `.sshcignore` itself is synchronized so every device sharing the target uses the same boundary. An existing local file that is excluded is neither overwritten nor removed by normal Pull or Force Pull. The screen warns when a rule excludes connection settings or keys because those files will not reach other devices.

The `.sshcignore` control file and the encrypted transfer documents for Vault and snippets always synchronize, even under a broad rule such as `*`. sshc continues to exclude bucket credentials, device-local history, live runtime locks, and `~/.ssh/sshc/machine-id`, which tells the devices apart. Each machine's settings (the preset it uses and its port) sync as a file of its own.

The Sync screen keeps routine operations separate from configuration. Bucket credentials and the encryption key live under Manage sync settings. Snapshot differences and S3 history are under Details and history. History initially shows the latest five entries; expand it or reveal S3 object names only when needed.

::: warning Sync encryption key
Each device may have a different master password. Devices sharing one target must use the same encryption key. Losing it makes remote snapshots impossible to decrypt.
:::

See [Push, pull, and history](/en/sync/workflow) for conflicts, force operations, and automatic sync.
