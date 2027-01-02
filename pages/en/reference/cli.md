---
title: CLI
description: The main sshc CLI commands.
---

# CLI

Use `sshc help` for the full command list. Use `sshc <command...> --help` or `sshc help <command...>` for the exact arguments accepted by an individual command, for example `sshc sync push --help` or `sshc help terminal send`.

An option that takes a value accepts both `--jobs 4` and `--jobs=4`. A short name such as `-j` accepts only `-j 4`. Giving the same option twice is an error.

The CLI uses the same OpenSSH configuration and the running engine's vault and sessions. For automation, use supported `--json` output instead of parsing human-readable text.

Codex and other AI agents can call the CLI directly. When the vault is unlocked and every host key and credential required by the route is already saved, non-interactive SSH uses the stored password, key passphrase, and assigned TOTP. The agent does not need the credential itself.

## `--json` output

A command run with `--json` prints exactly one JSON value on stdout, whether it succeeds or fails:

```json
{"schemaVersion":1,"success":true,"result":{}}
{"schemaVersion":1,"success":false,"failure":{"kind":"engine_not_running","retryable":true}}
```

When `success` is `true`, `result` holds the command's result. When it is `false`, `failure` holds the kind of failure (`kind`) and whether retrying the same operation later may succeed (`retryable`), and the exit code is non-zero. Decide on `success` and `kind` instead of parsing human-readable text. Only the report of a non-interactive Serial or Telnet run (`--non-interactive`) uses its own shape, which includes the transcript.

When sshc cannot parse the arguments, for example because an argument is missing or malformed or an option is given twice, the command does not start and prints no JSON even with `--json`. It writes the reason and the usage on stderr and exits with status 2. Stdout is empty in that case, so check the exit status before reading it as JSON.

## Engine and vault

```sh
sshc engine
sshc engine --port 60001
sshc engine --replace
sshc engine --background
sshc
sshc open
sshc open --no-browser
sshc open <alias>
sshc stop
sshc restart
sshc status --json
sshc logs
sshc logs -n 500
sshc version
sshc vault status
sshc vault create
sshc vault unlock
sshc vault lock
sshc vault change-password
sshc service install
sshc service status
sshc service restart
sshc service disable
sshc update
```

`sshc` without arguments and `sshc open` start the engine if needed (through the service on Linux when `sshc service install` registered one, otherwise in the background), wait until it is ready, print a one-time URL and open it in the browser. `sshc open --no-browser` performs the same startup but only prints the URL, for headless machines or use over SSH. The URL expires after 10 minutes; run `sshc open` again to get a new one.

`sshc open <alias>` opens the sshc engine running on an SSH host in the browser of the client (the machine `sshc open` runs on, which shows the screen). The client's engine connects to the host over SSH and receives the one-time URL printed by `sshc open --no-browser` there. It replaces the port with a relay listening on the client's `127.0.0.1`, prints the URL and opens it in the browser. Terminals and workspaces belong to the engine on the host, so they keep running there after the browser closes.

- The relay port is remembered per alias and reused, because the settings a browser saves are kept per port.
- The relay lasts until the client's engine stops. After that, or after the engine on the host restarts, run `sshc open <alias>` again.
- The SSH connection does not prompt. Accept a new host's key with `sshc ssh <alias>` first, and save any passphrase or password the host needs in Connections.
- It waits until the connection is made, including the time a VPN route takes to start or to be approved on a phone. Press Ctrl+C to stop waiting.
- The SSH server on the host must allow TCP forwarding to its `127.0.0.1` (`AllowTcpForwarding yes` or `local` in `sshd_config`). If it does not, the command says so before printing a URL.
- sshc must already be installed on the host. It is looked up on `PATH` and in `~/.local/bin`, `/home/linuxbrew/.linuxbrew/bin`, `/opt/homebrew/bin` and `/usr/local/bin`. The host must run macOS or Linux.
- Both machines listen on `127.0.0.1` only. On Linux, connections from another OS user on the client are not relayed.
- The client's sshc UI and the host's UI can be open in the same browser at the same time.

`sshc stop` asks the running engine to stop and waits for it to exit. Open terminals and transfers close. If no engine is running, it exits successfully. On Linux, macOS, and Windows, an enabled service starts the engine again at the next login; use `sshc service disable` to keep it stopped.

`sshc restart` restarts the engine: under the service registered by `sshc service install` when there is one, otherwise in the background. Open terminals and transfers close, so it asks first. Under the Linux service, [local shells stay open](/en/guide/install#keep-local-shells-across-a-restart). Add `--yes` to skip the prompt.

Before they ask, `sshc restart`, `sshc update`, and `sshc service install`, `restart`, and `disable` list the terminals that end when the engine stops. Terminals with a program that is working or waiting for an answer come first. Local shells that stay open across a restart are counted instead of listed. The list is left out while the engine is stopped or the vault is locked.

| Engine state | What `sshc restart` does |
|---|---|
| Running under the service | Restarts the service |
| A service is registered, and the engine runs outside it or is stopped | Stops the running engine and starts the service |
| No service is registered | Stops the running engine and starts it in the background |

A definition that an older sshc wrote for this installation is rewritten to the current form first. It refuses a service that is unmanaged or points at another executable, with exit code 1.

Background output is appended to `~/.ssh/sshc/logs/engine.log` (`%USERPROFILE%\.ssh\sshc\logs\engine.log` on Windows). If it exceeds 5 MiB before startup, it replaces `engine.log.1`. The directory and files are private to the user and excluded from encrypted sync. If the engine exits before it is ready, the CLI reports its exit code and the last 20 log lines.

With `sshc service install` on Linux, the log goes to the systemd journal.

`sshc logs` prints the last 100 lines of the log, oldest first. Change the number with `-n <lines>` (`--lines`, 1 to 100000). It also works while the engine is stopped or fails to start. It picks the log that matches how the engine runs, and names its source on stderr.

- With the Linux service registered, it reads the journal: the lines the engine wrote, and the lines systemd wrote about the service starting, stopping, and failing. Lines that programs in your terminals write to the journal are left out.
- When the engine runs outside that service, and in every other case, it reads `engine.log`, continuing into the end of `engine.log.1` when there are too few lines.
- When you run `sshc engine` in a terminal yourself, the log goes to that terminal only, so `sshc logs` cannot show it.

The log records when each terminal was opened, connected, lost its connection, and ended, and why the engine stopped. On the line for an ended terminal, `endedBy` is `itself`, `user` (you closed it), or `engine stop`. For a local shell kept across a restart, the log has `terminal handed over` and `terminal adopted`. A terminal that was killed has `signal=killed`. Terminal names, working directories, input, and output are not recorded.

`sshc engine` runs in the foreground. `--background` is used by services and background starts: it releases the console on Windows and appends stdout, stderr, and logs to the log file above. `sshc engine --port <n>` (1024–65535) pins the listening port. `sshc version` (`-v`, `--version`) prints this binary's version, and `sshc vault status` prints the same table as `sshc status` with the vault state.

`sshc status` prints two notices to stderr after the table: when the engine's version differs from this `sshc` (an older engine is still running after an update), and, on Linux and macOS, when a service is registered but the engine runs outside it. `sshc restart` fixes both. `--json` does not include them.

Interactive secrets such as the Vault master password display one `*` per typed character instead of the value. Backspace and `Ctrl+U` update the mask, and the plaintext is never written to Terminal scrollback.

`sshc service` manages a systemd user service on Linux, a launchd user agent on macOS, or a logon task on Windows.

| Subcommand | What it does |
|---|---|
| `install` | Registers a stable Homebrew, `install.sh`, or Windows `install.ps1` path |
| `restart` | Restarts an active service whose definition matches this installation |
| `disable` | Removes only a definition created by sshc |

`install`, `restart`, `disable`, and `update` show the planned changes and ask for confirmation. Use `-y` or `--yes` only when automation must skip the prompt.

`sshc service restart` refuses inactive, absent, unmanaged, outdated, or other-executable services with exit code 1. Restarting ends existing sessions and transfers; on Linux, local shells stay open. Success requires a verified engine handoff and status response. Linux and macOS also check the service PID; Windows checks that the handoff PID runs the registered executable. See [Installation](/en/guide/install) for recovery steps.

`sshc vault change-password` validates the current password as soon as you press Enter, before asking for a new password. Passwordless Vaults skip the current-password prompt. Leave both the new password and confirmation empty to remove password protection. A change signs out every signed-in browser. `sshc vault lock` keeps a passwordless Vault unlocked; set a master password to enable locking. After upgrading the CLI, restart the engine to apply these changes.

## OTP

```sh
sshc otp list [--json]
sshc otp <name>
sshc otp show <name> --json
sshc otp add <name>
sshc otp edit <name>
sshc otp remove <name> [-y|--yes]
```

`list` prints saved names and assignments only. `sshc otp <name>` and `show` print the previous, current, and next code plus the remaining lifetime of the current code, which makes a clock boundary visible. The provisioning secret stays inside the engine and is absent from both human and JSON output.

`add` and `edit` read a Base32 setup key or `otpauth://` URI from an interactive terminal, displaying `*` instead of the value. An assigned TOTP cannot be removed until its Connections assignments are cleared.

## SSH

```sh
sshc ssh
sshc ssh --list
sshc ssh <alias>
sshc ssh <alias> --non-interactive -- <command...>
sshc info <alias> --json
```

The Homebrew formula installs completions for bash, zsh, and fish. For other installation methods, add the matching command below to your shell startup file.

- Completion covers subcommands, options, enumerated values, and connection aliases for `sshc ssh`, `sshc info`, `sshc terminal create ssh`, `sshc sftp`, and `sshc vpn bind`/`unbind`.
- Alias candidates are read from the current `~/.ssh/config` and reachable `Include` files whenever you press Tab.
- An alias containing characters sshc refuses to launch or evaluate (shell metacharacters, whitespace, a leading `-`) is left out of both `sshc ssh --list` and completion, and the reason is reported on stderr.

Command parsing, per-command help, and bash, zsh, and fish completion are built from the same command definition. Names and choices offered by completion therefore match `sshc help` from the installed version.

```sh
# bash
source <(sshc completion bash)

# zsh
source <(sshc completion zsh)

# fish
sshc completion fish | source
```

On Linux, the system Bash completion loader may not search Homebrew's completion directory. If only filenames are offered, run `source <(sshc completion bash)` in the current shell. Add that line to `~/.bashrc` to load the current command definitions for each new shell. Reload it after updating sshc if the current shell still offers old commands.

`sshc info` resolves `Include`, `Match`, `ProxyJump`, encoding and the VPN route through the real connection path without an engine. It does not print saved credentials, `SetEnv` values or the `ProxyCommand` body.

When a saved host key changed, `sshc ssh` does not connect. It shows the fingerprints of the saved keys and the key offered now, then asks whether to remove the saved keys from `~/.ssh/known_hosts` and connect again. They are removed only when you type `yes`; do so only when you know why the key changed, such as a rebuilt server. See [Security](/en/reference/security).

```sh
sshc ssh bastion --non-interactive -- uname -a
```

Non-interactive SSH fails when it would need a question, such as an unknown host key, 2FA, or an unsaved password.

The remote command receives standard input. To run a script file, use `sshc ssh bastion --non-interactive -- sh < script.sh`.

Without `--non-interactive`, `sshc ssh <alias>` takes input only from a terminal. With a pipe or a file on standard input (`echo uptime | sshc ssh bastion`), it exits without connecting.

### Exit status

`sshc ssh <alias>`, and an interactive connection started from the `sshc ssh` picker, exit with:

- the remote shell's exit status once connected
- 2 for invalid arguments, or when standard input is not a terminal
- 1 when sshc fails before it starts the SSH connection, for example because the engine is unreachable, the vault is not unlocked, the engine refused the request, or the SSH configuration cannot be read
- 255, like OpenSSH's `ssh`, when the SSH connection fails (VPN route, name resolution, TCP connection, handshake, or authentication). Pressing `Ctrl+C` at a question during the connection (host key, password) also returns 255
- 130 when `Ctrl+C` is pressed while sshc checks that the engine is running and the vault is unlocked, or in the picker. Once connected, `Ctrl+C` goes to the remote host
- 0 when stopped by SIGTERM or SIGHUP (for example, when the terminal window is closed). On Windows, closing the window, signing out, and shutting down count as this
- 0 when the picker is closed without choosing a host

Serial and Telnet interactive sessions and `sshc engine` follow the same rule for SIGTERM and SIGHUP. An interactive connection stopped by a signal was stopped by the person closing the terminal or by whatever supervises the process, so it is not reported as a failure.

Runs meant for automation never return 0 when a signal stops them. `sshc ssh --non-interactive` returns the remote command's exit status, 2 for invalid arguments, and 255, like OpenSSH's `ssh`, when it could not connect. A signal ends it directly, so the shell sees 130 (`Ctrl+C`), 143 (SIGTERM), or 129 (SIGHUP). Serial and Telnet non-interactive runs return 130 (see [Serial and Telnet](/en/cli/serial-telnet)).

## Sync

```sh
sshc sync setup
sshc sync --json
sshc sync push [--force] [--json]
sshc sync pull [--force] [--json]
sshc sync now [--json]
sshc sync auto on|off [--json]
```

`sshc sync push` and `sshc sync pull` follow the transfer summary with one line per file, marked `added`, `modified`, or `removed`. When a plain `pull` stops because of a conflict or a removal, it prints the preview it did not apply in the same form on standard error. With `--json`, pull returns `written`, `added`, `removed`, and `conflicts`, and push returns `added`, `modified`, and `removed` as arrays of paths.

`sshc sync setup` shows the configured endpoint, bucket, path, region, and direction as defaults. Direction accepts `both`, `push`, or `pull`. The Access Key ID is shown as `*****` followed by its final five characters; the Secret Access Key and the sync encryption key (the `Sync key` prompt) are shown only as configured. Press Enter on blank secret prompts to keep the values already held by the engine. While a new hidden value is typed, each character appears as `*`, and Backspace updates the mask without printing the plaintext.

## VPN

Route the connections a VPN profile is attached to through a VPN of their own. A profile has no target: each connection reaches its own `HostName` and `Port`. Needs Docker on the machine sshc runs on. See [Per-connection VPN](/en/features/vpn).

```sh
sshc vpn [--json]
sshc vpn add <name>
sshc vpn edit <name>
sshc vpn remove <name> [-y|--yes]
sshc vpn rename <old name> <new name> [--json]
sshc vpn up <name> [--json]
sshc vpn down <name> [--json]
sshc vpn logs <name> [--json]
sshc vpn proxy <name> <host> <port>
sshc vpn bind <alias> <name> [--json]
sshc vpn unbind <alias> [--json]
```

`sshc vpn add` creates a new profile. If the name is already taken it changes nothing and suggests editing it with `sshc vpn edit`, or renaming it with `sshc vpn rename`.

It asks for the settings in an interactive terminal, including the DNS servers that resolve targets written as names. By type:

| Type | What it asks for |
|---|---|
| WireGuard | The path of the configuration file (`[Interface]` and `[Peer]`). The DNS servers come from its `DNS`. In `sshc vpn edit` a blank path keeps the stored file |
| OpenConnect | How to answer a device that asks one more question after the password (`none`, `approve` or `totp`) |
| OpenVPN | The path of the configuration file (.ovpn) and an optional username. The file is checked as it is read, and a directive that cannot be used is named with its line before anything is saved |
| IKEv2/IPsec | How to authenticate (`eap-mschapv2` or `psk`) and where the CA certificate that verifies the server is kept (blank trusts the public certificate authorities) |
| Tailscale | The tags (comma separated), whether to use subnet routes (`yes` or `no`), the URL of a control server you run yourself, and an auth key or an OAuth client secret. A blank DNS server becomes `100.100.100.100` |

How secrets are handled:

- The private key, the VPN password and the IPsec pre-shared key are read without echo and are never taken from command arguments or environment variables. They are stored in the vault.
- OpenVPN and WireGuard configuration files hold keys, so the whole file is stored in the vault as a secret.
- `sshc vpn edit` never shows a stored secret; one left blank keeps its stored value.

`sshc vpn edit` changes a saved profile. Every prompt starts from the saved value; a blank secret keeps the saved one, and `-` clears an optional setting. New secrets are asked for only when the type changes.

`sshc vpn` also prints the tunnel's interface, its address inside the VPN and when the route opened, for every route that is up.

`sshc vpn down` disconnects the route. The connections that use it are closed as well, and Terminal does not reconnect them automatically.

`sshc vpn remove` and `sshc vpn rename` need an unlocked vault. `sshc vpn rename` moves the settings, the stored secrets and the connections that use the profile to the new name together. A running route is taken down first, unless the new name is refused.

`sshc vpn logs` prints what the sshc engine recorded while preparing that profile's route, followed by the recent output of its container, with the stored secrets replaced by `[REDACTED]`. It is the first place to look when a route will not come up.

`sshc vpn proxy` pipes standard input and output through the route, so the host's own `ssh`, `scp` and `git` can use it from `~/.ssh/config`:

```text
Host lab
  HostName 10.9.9.1
  ProxyCommand sshc vpn proxy tundra %h %p
```

The target is passed as `%h %p` and is required. When the target cannot be reached it refuses rather than falling back to the ordinary uplink, and says why on standard error. The SSH handshake and the keys stay with `ssh`; sshc only carries the bytes.

A connection with a profile attached takes the same route from the terminal, from SFTP and from `sshc ssh <alias>`. When the route is not available the connection is refused rather than quietly sent over the ordinary uplink.

Attaching, detaching or replacing a profile with `bind` and `unbind` stops the saved password, one-time password and startup snippet assigned to that connection. Save the connection's Basic settings again under Connections in the Web UI, and assign the startup snippet again under Snippets. Renaming a profile with `sshc vpn rename` or editing it with `sshc vpn edit` keeps the assignments working.

## SFTP transfers

Transfers use the running engine and the same OpenSSH configuration, host-key checks, and Vault credentials as the Web UI. Specify remote paths as absolute POSIX paths such as `/var/log/app.log`, or start them with `~/` to count from the directory the SFTP server logs you into (usually your home). Quote `~`, as in `'~/logs/app.log'`: unquoted, your shell replaces it with the local home directory before sshc sees it. In local paths, a quoted `~` is read as the local home directory.

```sh
sshc sftp get bastion /var/log/app.log ./app.log
sshc sftp put bastion ./release.tar.gz /tmp/release.tar.gz
sshc sftp get bastion /srv/data ./data --recursive
sshc sftp put bastion ./public /var/www/public --recursive
sshc sftp get bastion /srv/archive ./archive --recursive --jobs 4
sshc sftp get bastion /srv/archive ./archive --recursive --max-total-size 8192
sshc sftp settings
sshc sftp settings --split-size 73 --split-jobs 6 --chunk-size 41
sshc sftp get bastion /backup/disk.img ./disk.img --split-size 100 --split-jobs 4 --chunk-size 512
sshc sftp put bastion ./disk.img /backup/disk.img --split-size 100 --split-jobs 4 --chunk-size 512
```

`sshc sftp settings` displays the split threshold, connections per file, and chunk size shared by Web and CLI. Add `--split-size` (16–1024 MiB), `--split-jobs` (1–128), or `--chunk-size` (8–4096 MiB) to persist only the supplied defaults. `--json` returns the saved values for automation.

`-j` or `--jobs` sets the number of files transferred concurrently from 1 to 8; the default is 1. Regular file uploads and downloads support up to 512 GiB.

Split options on `get` or `put` override the saved defaults for that invocation. Initial defaults are 100 MiB, one connection (no splitting), and 32 MiB chunks.

- `--split-jobs 1` disables splitting.
- To transfer in parallel, give `--split-jobs` for that run or change the saved default with `sshc sftp settings --split-jobs` or the Transfer Manager.
- `--split-jobs` accepts up to 128, while the actual connection count is limited by the number of unfinished chunks.
- A host that authenticates with a one-time code transfers over one connection whatever the setting.
- Concurrent split transfers multiply the total connection count, so choose a value that fits both the server and the device.

`put` and `get` behave like this:

- A transferred file is given the modification time of its source.
- Symlinks are transferred as what they point to, as WinSCP and scp do, and a link to a directory brings that directory's contents.
- A link whose target is missing, or an entry that is neither a file nor a directory, is reported on standard error as `skip` and counted in the result's `skipped` without stopping the rest.
- A directory sent with `--recursive` creates the remote directories it needs; a single-file `put` stops with `remote_directory_missing` when the destination directory does not exist.
- A newly created file gets the server's default permissions (its umask); a replaced file keeps its own.
- When a transfer fails, the reason and the file it stopped at are printed on standard error. A file that the client machine cannot read or write (no free space, no permission) is reported with the `kind` `local_file_failed`. Run the command again when a file changed during the transfer (`local_file_changed`, `remote_file_changed`) or arrived incomplete (`download_incomplete`).

Recursive downloads default to a safety budget of 64 levels below the selected root, 10,000 files and directories in total, and 1,024 MiB of file data. If a limit is reached, sshc stops before transferring anything. For an intentionally larger tree, raise the per-run limit with `--max-depth` (up to 256), `--max-entries` (up to 1,000,000), or `--max-total-size` (MiB, up to 8 TiB). These options apply only to `get --recursive`.

In an interactive terminal, `sshc sftp get` displays one progress bar for each SFTP connection while the engine prepares the remote file. A split transfer therefore shows one line per connection, while a non-split transfer shows one. Only files still transferring are shown, and a file's lines disappear when it finishes. When several files are transferred, the first line counts the finished files. Progress is suppressed for `--json` and non-interactive output so automation remains clean.

Existing files are never overwritten implicitly. `--overwrite` shows one confirmation before replacing them; add `--yes` only when automation must skip that confirmation. Use `--skip-existing` to preserve existing files or `--dry-run` to inspect the plan without changing anything. With `--json`, stdout contains one JSON result while progress remains on stderr. Pressing `Ctrl+C` also cancels the remote temporary upload.

## Serial / Telnet

```sh
sshc serial
sshc serial /dev/ttyUSB0 --baud 9600
sshc telnet console.example:23
```

Press `Ctrl+]` to leave an interactive Serial or Telnet connection. Telnet neither encrypts the connection nor authenticates the server.

## Terminal control

Inspect, create, and control terminals owned by the running engine.

```sh
sshc terminal list --json
sshc terminal create ssh bastion --json
sshc terminal create shell --json
sshc terminal create shell --workspace "sshc dev"
sshc terminal show <session-id> --json
sshc terminal read <session-id> --cursor 0 --limit 4096 --json
sshc terminal send <session-id> --text 'uptime' --json
sshc terminal send <session-id> --text 'partial input' --no-enter
sshc terminal press <session-id> Ctrl+C
sshc terminal press <session-id> ArrowDown ArrowDown Enter
sshc terminal wait <session-id> --for connected --timeout 30s --json
sshc terminal rename <session-id> deploy
sshc terminal rename <session-id> --auto
sshc terminal rename self deploy
sshc terminal close <session-id>
```

`<session-id>` may be shortened to its first 8 or more characters as long as no other session shares them. `self` stands for the session the command runs in.

- `self` works in a local shell opened by the running engine, which it recognises by the `SSHC_SESSION_ID` environment variable. Shells opened by an older version that did not set it need to be opened again.
- `self` does not work inside tmux or screen, where the variable keeps pointing at the earlier session after you attach from another one.
- When the session cannot be told, the command changes nothing and ends with `terminal_self_unknown`.

`create shell` opens a local shell on the engine host. `send` appends Enter (CR) by default; `--no-enter` sends the text as is.

A session opened with `create` goes into the hidden Agents [workspace](/en/features/workspace) by default, so connections opened by LLMs and scripts stay out of the sidebar. `--workspace` puts it in another workspace, named by ID or name. Until they are renamed, the built-in Main and Agents workspaces go by the names the web UI shows (メイン and エージェント in Japanese) or by their IDs, `default` and `agents`. `list` also shows the workspace ID of each session.

`read` returns a scrollback cursor and warns when an older position has already been discarded. `send` and `press` check the current process generation to avoid sending to a replacement process.

`send --snippet` sends a saved [snippet](/en/terminal/commands). Name it by the ID or the name that `sshc terminal snippets` lists.

```sh
sshc terminal snippets
sshc terminal send <session-id> --snippet deploy branch=main
```

- Put the values of its variables after it as `name=value`. Variables you leave out take their defaults.
- A snippet with a secret variable cannot be sent unless that value may be left out, because other processes on the same machine can see command arguments. Send it from the web UI.
- A snippet made of steps cannot be sent, because its steps run only when a connection starts.

`press` presses keys in order, for programs that wait for a key rather than a line, such as editors, pagers, and prompts with choices.

- The keys are `Escape`, `Enter`, `Tab`, `Space`, `Backspace`, `Insert`, `Delete`, `Home`, `End`, `PageUp`, `PageDown`, `ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, `F1` to `F12`, and single characters such as `y` or `1`.
- Put `Ctrl+`, `Alt+`, or `Shift+` in front, as in `Ctrl+C` or `Shift+Tab`.
- One command takes up to 64 keys. If it does not know one of them, it sends nothing.

A name set with `rename` is pinned, so titles that programs set no longer change it.

- `--auto` unpins it and, like **Use automatic name** in the app, shows the title the program set, or else the connection alias or shell name. A name and `--auto` cannot be given together.
- Put a name that starts with `-` after `--`, as in `sshc terminal rename <session-id> --json -- -dev`. Nothing after `--` is read as an option.
- In the `--json` result, `presentation.titlePinned` tells whether the name is pinned.

### Move, close, and reconnect sessions

These commands do what the app does.

```sh
sshc terminal move self --workspace "sshc dev"
sshc terminal move <session-id> --before <session-id>
sshc terminal close <session-id> --allow-undo
sshc terminal undo-close <session-id>
sshc terminal reconnect <session-id>
sshc terminal stop-reconnect <session-id>
sshc terminal restore --list --json
sshc terminal restore
sshc terminal profiles
sshc terminal create shell --profile <id> --directory ~/src
sshc terminal create ssh user@host:2222
```

- `move` puts the session before the one named by `--before`, or else at the end of the workspace. Without `--workspace`, it joins the workspace of the `--before` session.
- `close` stops the process at once. With `--allow-undo` the process keeps running for the undo time in Settings, as when you close a session in the app, and `undo-close` brings the session back meanwhile.
- `restore` [reopens](/en/features/terminal#reopen-sessions-after-a-stop) the sessions that were open when the engine last stopped. `--list` only lists them, and `--discard` forgets them. `--start-programs` also resumes the Claude Code conversations that were running.
- `--directory` for `create` is the directory to start in. For SSH, give an absolute path on the host or one under its home, such as `~/src`. `--profile` takes a shell ID shown by `profiles`.

### Look at Claude Code and other programs

Read the states that programs report to sshc, and the conversation of a Claude Code.

```sh
sshc terminal waiting --json
sshc terminal programs <session-id>
sshc terminal directory <session-id>
sshc terminal conversation <session-id>
sshc terminal conversation <session-id> --id
sshc terminal attach-image <session-id> screenshot.png
```

- `waiting` lists the programs that wait for a permission or an answer, with their session IDs.
- `programs` lists the states of the programs in one session, including subagents.
- `directory` prints the working directory of the program running in a local shell. It works only on Linux.
- `conversation` prints the conversation of the Claude Code running in the session, as the [chat view](/en/features/terminal) shows it. Pass the printed position to `--before` to read earlier entries. `--id` prints only the ID that `claude --resume` takes. The ID may not be available right after Claude Code starts.
- `attach-image` copies an image to the machine where the Claude Code runs and prints its path there. Type that path with `send --no-enter` to have Claude Code read the image.

### Port forwarding

Add a port forward to a connected SSH session. It ends when the session closes.

```sh
sshc terminal forward <session-id> local 8080 localhost:80
sshc terminal forward <session-id> remote 9000 localhost:3000
sshc terminal forward <session-id> dynamic 1080
sshc terminal show <session-id>
sshc terminal stop-forward <session-id> <forward-id>
sshc terminal retry-forward <session-id> <forward-id>
```

Port `0` lets the engine choose a free port for `local` and `dynamic`. `show` lists the forward IDs. `retry-forward` opens a forward that could not be opened when the session connected.

### Sessions of an engine on another host

`sshc terminal` and `sshc workspace` work on the sshc engine of the machine they run on. To work on the engine of another host, as [remote sessions](/en/features/remote-session) do, run the same command on that host.

```sh
sshc ssh bastion --non-interactive -- sshc terminal list
```

If `sshc` is not found there, give its absolute path on that host.

## Workspaces

Manage the [workspaces](/en/features/workspace) that group terminal sessions.

```sh
sshc workspace list
sshc workspace create "sshc dev"
sshc workspace create "trial" --hidden
sshc workspace rename "trial" "checks"
sshc workspace rename default --auto
sshc workspace hide "checks"
sshc workspace unhide "checks"
sshc workspace move "checks" --before default
sshc workspace delete "checks"
```

- Name a workspace by ID or name.
- `create` and `rename` refuse a name another workspace already has: the command changes nothing and ends with `terminal_workspace_exists`. Upper and lower case count as the same. Main and Agents, and their names on the Japanese screen (メイン and エージェント), are refused too.
- Workspaces that an earlier version created with the same name stay as they are. When several share the name you give, the command changes nothing and ends with `terminal_workspace_ambiguous`; use the ID instead.
- `rename --auto` returns Main and Agents to their original names.
- `move` without `--before` puts the workspace at the end.
- `delete` asks first; `--yes` skips the question. The sessions inside stay open and move to Main.

Split view and which session is on screen belong to each browser tab. The engine does not hold them, so no command can change them.
