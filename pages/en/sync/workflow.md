---
title: Push, pull, and history
description: Understand Git-like sync, automatic checks, conflicts, and force operations.
---

# Push, pull, and history

sshc does not auto-merge snapshots. It compares local and remote revisions and makes the direction explicit.

1. Refresh bucket status to read the live object and history.
2. Review additions, changes, and removals.
3. Push when local is authoritative, or pull when remote is authoritative.
4. Resolve conflicts and removals with an explicit operation.

`sshc sync now` runs one automatic sync in the configured direction. With send and receive, it first takes in remote changes that do not conflict and do not delete local files, then sends local changes. Receive-only only receives and send-only only sends. It stops without overwriting anything when changes on both sides conflict, when receiving would delete local files, or when the reviewed remote history has moved or been deleted. When it stops, or when sync is not configured, it prints the reason and exits with code 1.

Conflict previews show `0600` and `0700` permission differences alongside content changes, separated into the last sync, the client (the machine that shows the screen), and the remote. Files kept locally as `0400` or executable `0500` are checked against their actual permissions before replacement.

When automatic sync is enabled, sshc polls remote state once a minute while the Vault is unlocked, without uploading during the check. Changes made through sshc are pushed once after a five-second quiet period. Changes from external editors are detected by the next remote check and use the same delay. A remote update is handled before any local push.

The configured direction limits automatic work:

| Direction | Remote check | Pull | Push |
|---|---|---|---|
| Bidirectional | Every minute | When safe to apply | Five seconds after the last local change |
| Receive-only | Every minute | When safe to apply | Never |
| Send-only | Every minute; checked again when sending | Never | Five seconds after the last local change |

When receive-only history diverges, automatic receive stops rather than rolling local state back. Review the current remote to see its creation time, source, and changed files, then explicitly accept it as authoritative. Receive-only operations do not write to S3.

Force Push issues a short-lived confirmation token bound to the configured binding generation, target identity, and current live ETag. Inside the operation lock, sshc verifies the same binding and target again before using a conditional PUT against that ETag. A later remote write or a switch to another bucket or path—even one with the same ETag—is therefore rejected without overwriting it.

Force Pull previews conflicts and removals with the remote selected as authoritative. Apply verifies again that neither the reviewed remote snapshot nor the local files changed, and writes nothing locally if either did.

Bucket history is read directly from S3. The screen initially shows the latest five entries. Expand the list or reveal long S3 object names only when needed. Listing encrypted objects does not require decryption; content diffs and restoration require the encryption key.

Restoring an earlier snapshot does not count as a local change to push. To send the restored contents to other machines, use **Force send** after restoring. After that, the history diverges on machines that already received the previous head, and their automatic sync stops. On those machines, select **Review current remote** or **Force receive**, check the contents, and receive them.

Showing or restoring history on a receive-only device never rewrites the snapshot in S3.

Remote snapshots are read only in schema v6. Schema v5 snapshots written by sshc before v0.24.0 are not read. If a v5 snapshot is still the live snapshot of a target, overwrite it with Force Push from a device allowed to send. v5 snapshots left in history can be neither shown nor restored.

```sh
sshc sync
sshc sync push --json
sshc sync push --force --json
sshc sync pull --json
sshc sync pull --force --json
sshc sync now --json
sshc sync auto on
```

`sync pull --force` treats the current remote as authoritative, previews it, and applies only after rechecking the same ETag and revision. `sync push --force` replaces the remote; passing `--force` is itself the explicit confirmation that you resolved the conflict locally, and no interactive prompt follows. Review the difference under **Review changes** in the web UI before running it.
