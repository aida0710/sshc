// Package clispec is the single declarative source for sshc's command tree.
// Parser dispatch, help topics and shell-completion vocabulary are generated
// from this package; semantic flag parsing remains beside each command handler.
package clispec

import (
	"fmt"

	sftpcore "sshc/internal/sftp"
)

type Command struct {
	Name    string
	Route   string
	Aliases []string
	Help    string
	Actions []Action
}

type Action struct {
	Name string
	Help string
}

var Commands = []Command{
	{Name: "engine", Route: "engine", Help: `usage:
  sshc engine [--port <n>] [--replace] [--background]

Start the engine in the foreground.
  --port <n>  listen on a port from 1024 to 65535
  --replace   stop the running engine first, without asking
  --background run without a terminal and write engine logs; used by services and background starts
`},
	{Name: "ssh", Route: "ssh", Help: `usage:
  sshc ssh
  sshc ssh --list
  sshc ssh <alias>
  sshc ssh <alias> --non-interactive -- <command>

Choose or connect to a Host alias from ~/.ssh/config.
`},
	{Name: "info", Route: "info", Help: `usage:
  sshc info <alias> [--json]

Print the resolved SSH target without connecting.
`},
	{Name: "sync", Route: "sync", Help: `usage:
  sshc sync [--json]
  sshc sync setup
  sshc sync push [--force] [--json]
  sshc sync pull [--force] [--json]
  sshc sync now [--json]
  sshc sync auto on|off [--json]
`, Actions: []Action{
		{Name: "setup", Help: "usage:\n  sshc sync setup\n\nConfigure synchronization in an interactive terminal. Existing values become defaults; blank hidden values keep configured credentials. Direction accepts both, push, or pull.\n"},
		{Name: "push", Help: "usage:\n  sshc sync push [--force] [--json]\n\nPush local synchronization changes through the running engine.\n"},
		{Name: "pull", Help: "usage:\n  sshc sync pull [--force] [--json]\n\nPull synchronization changes through the running engine.\n"},
		{Name: "now", Help: "usage:\n  sshc sync now [--json]\n\nRun one synchronization cycle through the running engine.\n"},
		{Name: "auto", Help: "usage:\n  sshc sync auto on|off [--json]\n\nEnable or disable automatic synchronization.\n"},
	}},
	{Name: "terminal", Route: "terminal", Help: `usage:
  sshc terminal list [--json]
  sshc terminal show <session-id> [--json]
  sshc terminal read <session-id> [--cursor N] [--limit N] [--json]
  sshc terminal send <session-id> --text <text> [--no-enter] [--json]
  sshc terminal send <session-id> --snippet <id-or-name> [<variable>=<value>...] [--no-enter] [--json]
  sshc terminal snippets [--json]
  sshc terminal press <session-id> <key>... [--json]
  sshc terminal wait <session-id> --for <state> [--timeout D] [--json]
  sshc terminal create shell [--profile <id>] [options] [--json]
  sshc terminal create ssh <alias>|<user@host[:port]> [options] [--json]
  sshc terminal profiles [--json]
  sshc terminal rename <session-id> <title> [--json]
  sshc terminal rename <session-id> --auto [--json]
  sshc terminal move <session-id> [--workspace <id-or-name>] [--before <session-id>] [--json]
  sshc terminal close <session-id> [--allow-undo] [--json]
  sshc terminal undo-close <session-id> [--json]
  sshc terminal reconnect <session-id> [--json]
  sshc terminal stop-reconnect <session-id> [--json]
  sshc terminal forward <session-id> local|remote <port> <host:port> [--json]
  sshc terminal forward <session-id> dynamic <port> [--json]
  sshc terminal stop-forward <session-id> <forward-id> [--json]
  sshc terminal retry-forward <session-id> <forward-id> [--json]
  sshc terminal restore [--list | --discard | --start-programs] [--json]
  sshc terminal waiting [--json]
  sshc terminal programs|directory <session-id> [--json]
  sshc terminal conversation <session-id> [--id | --before <cursor>] [--json]
  sshc terminal attach-image <session-id> <file> [--json]

Options for create: --workspace <id-or-name> --directory <path>

A session ID may be shortened to a unique prefix of at least 8 characters.
self stands for the terminal this command runs in, when that is a local shell
opened by the running engine and not inside tmux or screen.
`, Actions: []Action{
		{Name: "list", Help: "usage:\n  sshc terminal list [--json]\n\nList terminals owned by the running engine.\n"},
		{Name: "show", Help: "usage:\n  sshc terminal show <session-id> [--json]\n\nShow one terminal. The ID may be a unique lowercase hexadecimal prefix, or\nself for the terminal this command runs in.\n"},
		{Name: "read", Help: "usage:\n  sshc terminal read <session-id> [--cursor N] [--limit N] [--json]\n\nRead retained terminal output from a byte cursor.\n"},
		{Name: "send", Help: "usage:\n  sshc terminal send <session-id> --text <text> [--no-enter] [--json]\n  sshc terminal send <session-id> --snippet <id-or-name> [<variable>=<value>...] [--no-enter] [--json]\n\nSend text, or a saved snippet, to the current process generation. A carriage\nreturn is appended unless --no-enter is set. A snippet with a secret variable\nis sent only from the web UI, because command arguments are visible to other\nprocesses.\n"},
		{Name: "snippets", Help: "usage:\n  sshc terminal snippets [--json]\n\nList the saved snippets that sshc terminal send --snippet sends, with the\nvariables each one takes.\n"},
		{Name: "press", Help: "usage:\n  sshc terminal press <session-id> <key>... [--json]\n\nPress keys in order, for programs that wait for a key rather than a line, such\nas editors, pagers, and prompts with choices.\n\nKeys: Escape Enter Tab Space Backspace Insert Delete Home End PageUp PageDown\n      ArrowUp ArrowDown ArrowLeft ArrowRight F1 to F12, or one character\nPut Ctrl+, Alt+ or Shift+ in front of a key, as in Ctrl+C and Shift+Tab.\n"},
		{Name: "wait", Help: "usage:\n  sshc terminal wait <session-id> --for <state> [--timeout D] [--json]\n\nStates: connecting, connected, reconnecting, exited.\n"},
		{Name: "create", Help: "usage:\n  sshc terminal create shell [--profile <id>] [--workspace <id-or-name>] [--directory <path>] [--json]\n  sshc terminal create ssh <alias>|<user@host[:port]> [--workspace <id-or-name>] [--directory <path>] [--json]\n\nCreate a local shell or SSH terminal in the running engine. It goes into the\nhidden agents workspace unless --workspace names another one by ID or name,\nso terminals opened by scripts and agents stay out of the sidebar. The\nbuilt-in workspaces default and agents also go by the names the web UI shows\nfor them, such as Main and Agents.\n  --profile <id>      start a shell listed by sshc terminal profiles\n  --directory <path>  start in this directory; for ssh, an absolute path on the\n                      host or one under its home, such as ~/src\n"},
		{Name: "profiles", Help: "usage:\n  sshc terminal profiles [--json]\n\nList the shells that sshc terminal create shell --profile accepts. * marks the\ndefault.\n"},
		{Name: "rename", Help: "usage:\n  sshc terminal rename <session-id> <title> [--json]\n  sshc terminal rename <session-id> [--json] -- <title>\n  sshc terminal rename <session-id> --auto [--json]\n\nPin the title of a terminal owned by the running engine, so titles that\nprograms set no longer replace it. --auto unpins it and returns to the\nautomatic name: the title the program set, or else the Host alias or shell\nname.\n\nA title that starts with - is read as an option, so put it after --.\n"},
		{Name: "move", Help: "usage:\n  sshc terminal move <session-id> --workspace <id-or-name> [--before <session-id>] [--json]\n  sshc terminal move <session-id> --before <session-id> [--json]\n\nMove a terminal to another workspace, or change its place in the sidebar. It\ngoes before the terminal named by --before, or else to the end of the\nworkspace. Without --workspace it joins the workspace of that terminal.\n"},
		{Name: "close", Help: "usage:\n  sshc terminal close <session-id> [--allow-undo] [--json]\n\nClose a terminal owned by the running engine and stop its process at once.\n  --allow-undo  keep the process for the undo time set in Settings, as closing\n                in the web UI does, so sshc terminal undo-close can bring it back\n"},
		{Name: "undo-close", Help: "usage:\n  sshc terminal undo-close <session-id> [--json]\n\nBring back a terminal closed in the web UI or with close --allow-undo, while\nits undo time lasts.\n"},
		{Name: "reconnect", Help: "usage:\n  sshc terminal reconnect <session-id> [--json]\n\nReconnect an SSH terminal whose connection ended, or skip the wait before its\nnext automatic attempt.\n"},
		{Name: "stop-reconnect", Help: "usage:\n  sshc terminal stop-reconnect <session-id> [--json]\n\nStop the automatic reconnection of an SSH terminal.\n"},
		{Name: "forward", Help: "usage:\n  sshc terminal forward <session-id> local <port> <host:port> [--json]\n  sshc terminal forward <session-id> remote <port> <host:port> [--json]\n  sshc terminal forward <session-id> dynamic <port> [--json]\n\nForward a port through a connected SSH terminal until it closes. local listens\non this machine and connects from the host, remote listens on the host and\nconnects from this machine, and dynamic is a SOCKS proxy on this machine. Port\n0 lets the engine choose a free port for local and dynamic. sshc terminal show\nlists the forwards and their IDs.\n"},
		{Name: "stop-forward", Help: "usage:\n  sshc terminal stop-forward <session-id> <forward-id> [--json]\n\nStop one forward without closing the terminal.\n"},
		{Name: "retry-forward", Help: "usage:\n  sshc terminal retry-forward <session-id> <forward-id> [--json]\n\nOpen a saved forward that could not be opened when the terminal connected.\n"},
		{Name: "restore", Help: "usage:\n  sshc terminal restore [--start-programs] [--json]\n  sshc terminal restore --list [--json]\n  sshc terminal restore --discard [--json]\n\nReopen the terminals that were open when the engine last stopped, as the web UI\noffers after a restart.\n  --list            only list the terminals that can be reopened\n  --discard         forget them without reopening\n  --start-programs  also resume the Claude Code conversations that were running\n"},
		{Name: "waiting", Help: "usage:\n  sshc terminal waiting [--json]\n\nList the programs that wait for you, such as a Claude Code asking for\npermission, with the terminals they run in.\n"},
		{Name: "programs", Help: "usage:\n  sshc terminal programs <session-id> [--json]\n\nList the states that the programs in a terminal report, including the\nsubagents of a coding agent.\n"},
		{Name: "directory", Help: "usage:\n  sshc terminal directory <session-id> [--json]\n\nPrint the directory that the program in the foreground of a local shell works\nin. Linux only.\n"},
		{Name: "conversation", Help: "usage:\n  sshc terminal conversation <session-id> [--before <cursor>] [--json]\n  sshc terminal conversation <session-id> --id [--json]\n\nPrint the conversation of the Claude Code in the foreground of a terminal, as\nthe chat view shows it.\n  --before <cursor>  print the entries before the cursor of an earlier answer\n  --id               print only the ID that claude --resume takes\n"},
		{Name: "attach-image", Help: "usage:\n  sshc terminal attach-image <session-id> <file> [--json]\n\nCopy an image to the machine where the Claude Code in a terminal runs, and\nprint its path there. Send that path to the terminal to have Claude Code read\nthe image. PNG, JPEG, GIF and WebP up to 20 MiB.\n"},
	}},
	{Name: "workspace", Route: "workspace", Help: `usage:
  sshc workspace list [--json]
  sshc workspace create <name> [--hidden] [--json]
  sshc workspace rename <workspace> <name> [--json]
  sshc workspace rename <workspace> --auto [--json]
  sshc workspace hide <workspace> [--json]
  sshc workspace unhide <workspace> [--json]
  sshc workspace move <workspace> [--before <workspace>] [--json]
  sshc workspace delete <workspace> [-y|--yes]

Manage the workspaces that group terminals in the sidebar. <workspace> is an ID
or a name. The built-in workspaces default and agents also go by the names the
web UI shows for them, such as Main and Agents.
`, Actions: []Action{
		{Name: "list", Help: "usage:\n  sshc workspace list [--json]\n\nList the workspaces in sidebar order.\n"},
		{Name: "create", Help: "usage:\n  sshc workspace create <name> [--hidden] [--json]\n\nCreate a workspace. --hidden keeps it out of the sidebar until it is unhidden.\nA name that starts with - goes after --.\n"},
		{Name: "rename", Help: "usage:\n  sshc workspace rename <workspace> <name> [--json]\n  sshc workspace rename <workspace> --auto [--json]\n\nRename a workspace. --auto returns a built-in workspace to the name the web UI\ngives it. A name that starts with - goes after --.\n"},
		{Name: "hide", Help: "usage:\n  sshc workspace hide <workspace> [--json]\n\nHide a workspace from the sidebar. Its terminals keep running.\n"},
		{Name: "unhide", Help: "usage:\n  sshc workspace unhide <workspace> [--json]\n\nShow a hidden workspace in the sidebar again.\n"},
		{Name: "move", Help: "usage:\n  sshc workspace move <workspace> [--before <workspace>] [--json]\n\nMove a workspace before another one, or to the end without --before.\n"},
		{Name: "delete", Help: "usage:\n  sshc workspace delete <workspace> [-y|--yes]\n\nDelete a workspace after confirmation. Its terminals stay open and move to the\ndefault workspace. The built-in workspaces cannot be deleted.\n"},
	}},
	{Name: "sftp", Route: "sftp", Help: sftpHelp(), Actions: []Action{
		{Name: "get", Help: "usage:\n  sshc sftp get <alias> <remote-path> <local-path> [options]\n\nDownload a file or, with --recursive, a directory. Existing files require\n--overwrite and confirmation, or --skip-existing.\n"},
		{Name: "put", Help: "usage:\n  sshc sftp put <alias> <local-path> <remote-path> [options]\n\nUpload a file or, with --recursive, a directory. Existing files require\n--overwrite and confirmation, or --skip-existing.\n"},
		{Name: "settings", Help: "usage:\n  sshc sftp settings [--split-size <MiB>] [--split-jobs <n>] [--chunk-size <MiB>] [--speed-limit <KiB/s>] [--reconnect-attempts <n>] [--json]\n\nShow the engine-wide transfer defaults. Speed limit 0 is unlimited;\nreconnect attempts 0 disables automatic recovery (maximum 10). Supplied values are persisted and\nused by Web and CLI transfers; get/put flags still override one invocation.\nThe split settings apply to uploads. A download is relayed over one connection\nunless its get names --split-jobs.\nThe CLI get/put client does not automatically retry connection failures.\n"},
	}},
	{Name: "serial", Route: "serial", Help: `usage:
  sshc serial [--json]
  sshc serial <device> [options]
  sshc serial <device> [options] --non-interactive --expect REGEX|--read-for D [automation] -- <text>
  sshc serial <device> [options] --non-interactive --script FILE|- [automation]

Options: --baud N --data-bits 5..8 --parity none|odd|even|mark|space
         --stop-bits 1|1.5|2 --flow none|rtscts|xonxoff
         --dtr on|off --rts on|off --break D --encoding NAME
Automation: --expect REGEX | --read-for D | --script FILE|-
            --timeout D --settle D --max-bytes N --line-ending MODE
            --require-output --json
`},
	{Name: "telnet", Route: "telnet", Help: `usage:
  sshc telnet <host>[:port] [options]
  sshc telnet <host>[:port] [options] --non-interactive --expect REGEX|--read-for D [automation] -- <text>
  sshc telnet <host>[:port] [options] --non-interactive --script FILE|- [automation]

Options: --connect-timeout D --terminal-type TYPE --encoding NAME
Automation: --expect REGEX | --read-for D | --script FILE|-
            --timeout D --settle D --max-bytes N --line-ending MODE
            --require-output --json
`},
	{Name: "open", Route: "open", Help: "usage:\n  sshc open [--no-browser]\n  sshc open <alias> [--no-browser]\n\nStart the engine if needed, print a one-time UI URL and open it in your browser. On Linux, when sshc service install registered a service for this installation, the engine starts under that service; otherwise it starts in the background.\n\nWith an alias, open the sshc engine running on that SSH host instead. This machine's engine connects to the host without prompting, asks the sshc there for a one-time UI URL, and relays it to a port on this machine's 127.0.0.1 that stays the same for the alias. Terminals opened there keep running on that host after the browser closes. The relay lasts until this machine's engine stops; run the command again to reopen it. sshc must already be installed on the host, its SSH server must allow TCP forwarding, and its host key and credentials must already be accepted or saved here.\n  --no-browser  print the URL without opening a browser\n"},
	{Name: "stop", Route: "stop", Help: "usage:\n  sshc stop\n\nAsk the running engine to stop and wait for it to exit.\n"},
	{Name: "restart", Route: "restart", Help: "usage:\n  sshc restart [-y|--yes]\n\nRestart the engine the way this machine runs it: under the sshc-managed user service when one is installed, otherwise in the background. An engine running outside an installed service is stopped first, then the service starts it. A definition written by an older sshc for this installation is rewritten to the current form first. A service definition that is not managed by sshc or belongs to another installation is refused. The command shows the plan and asks for confirmation unless -y or --yes is given. Existing connections and transfers will be interrupted.\n"},
	{Name: "status", Route: "status", Help: "usage:\n  sshc status [--json]\n\nPrint what the running engine is doing.\n"},
	{Name: "logs", Route: "logs", Help: "usage:\n  sshc logs [-n <lines>]\n\nPrint the last lines of the sshc engine's log, oldest first. The engine does not have to be running. Where the log is depends on how the engine runs: the systemd journal for the user service on Linux, and logs/engine.log under ~/.ssh/sshc otherwise. The command names its source on standard error. An engine started with sshc engine writes its log to that terminal only.\n  -n, --lines <lines>  how many lines to print, up to 100000 (default 100)\n"},
	{Name: "update", Route: "update", Help: "usage:\n  sshc update [-y|--yes]\n\nUpdate an installation managed by Homebrew, install.sh or install.ps1. The command shows the plan and asks before changing the installation; -y or --yes skips the prompt.\n"},
	{Name: "service", Route: "service", Help: "usage:\n  sshc service install [-y|--yes]\n  sshc service status\n  sshc service restart [-y|--yes]\n  sshc service disable [-y|--yes]\n\nManage the sshc engine as a systemd user service on Linux, a launchd user agent on macOS, or a logon task on Windows. Mutating actions show the plan and ask for confirmation; -y or --yes skips the prompt.\n", Actions: []Action{
		{Name: "install", Help: "usage:\n  sshc service install [-y|--yes]\n\nInstall and start the sshc user service on Linux, macOS, or Windows. A running engine is stopped first, so the service can start its own; existing connections and transfers will be interrupted. The command asks for confirmation unless -y or --yes is given.\n"},
		{Name: "status", Help: "usage:\n  sshc service status\n\nPrint whether the sshc-managed user service is active.\n"},
		{Name: "restart", Help: "usage:\n  sshc service restart [-y|--yes]\n\nRestart an active sshc-managed user service on Linux, macOS, or Windows. The definition must match this installation's stable executable and the current service definition. Inactive, absent, unmanaged, outdated, or other-installation services are refused. The command shows the plan and asks for confirmation unless -y or --yes is given. Existing connections and transfers will be interrupted. Success requires a verified engine handoff and status response, plus the service PID on Linux/macOS or the registered executable on Windows.\n"},
		{Name: "disable", Help: "usage:\n  sshc service disable [-y|--yes]\n\nStop and remove the sshc-managed user service. The command asks for confirmation unless -y or --yes is given.\n"},
	}},
	{Name: "otp", Route: "otp", Help: "usage:\n  sshc otp list [--json]\n  sshc otp <name> [--json]\n  sshc otp show <name> [--json]\n  sshc otp add <name>\n  sshc otp edit <name>\n  sshc otp remove <name> [-y|--yes]\n\nList and manage TOTP credentials in the unlocked vault. Showing a credential prints the previous, current, and next short-lived code; the provisioning secret never leaves the engine. Add and edit read the setup key interactively without echoing it.\n", Actions: []Action{
		{Name: "list", Help: "usage:\n  sshc otp list [--json]\n\nList saved TOTP names and assigned hosts without revealing codes or setup keys.\n"},
		{Name: "show", Help: "usage:\n  sshc otp show <name> [--json]\n  sshc otp <name> [--json]\n\nPrint the previous, current, and next code for one saved TOTP. The provisioning secret remains inside the engine.\n"},
		{Name: "add", Help: "usage:\n  sshc otp add <name>\n\nRead a Base32 setup key or otpauth URI from an interactive terminal and store it under a new name.\n"},
		{Name: "edit", Help: "usage:\n  sshc otp edit <name>\n\nInteractively replace the setup key of one saved TOTP.\n"},
		{Name: "remove", Help: "usage:\n  sshc otp remove <name> [-y|--yes]\n\nRemove an unused saved TOTP after confirmation. Assigned credentials must be unassigned from their connections first.\n"},
	}},
	{Name: "vpn", Route: "vpn", Help: "usage:\n  sshc vpn [--json]\n  sshc vpn add <name>\n  sshc vpn edit <name>\n  sshc vpn remove <name> [-y|--yes]\n  sshc vpn rename <name> <new-name> [--json]\n  sshc vpn up <name> [--json]\n  sshc vpn down <name> [--json]\n  sshc vpn logs <name> [--json]\n  sshc vpn proxy <name> <host> <port>\n  sshc vpn bind <alias> <name> [--json]\n  sshc vpn unbind <alias> [--json]\n\nRoute the SSH connections a profile is bound to through a VPN of their own, over WireGuard, L2TP/IPsec, OpenConnect, OpenVPN, IKEv2/IPsec or Tailscale. A profile holds the VPN settings only; each connection reaches its own HostName and Port through it. The tunnel lives in a container, so the host default route, DNS and VPN client are untouched. Requires Docker on this machine. Add reads the secrets interactively without echoing them.\n", Actions: []Action{
		{Name: "add", Help: "usage:\n  sshc vpn add <name>\n\nCreate a VPN profile. Secrets are read interactively and stored in the vault. Bind it to connections with sshc vpn bind.\n"},
		{Name: "edit", Help: "usage:\n  sshc vpn edit <name>\n\nChange a VPN profile interactively. Every prompt starts from the saved value; a blank secret keeps the saved one, and - clears an optional setting.\n"},
		{Name: "remove", Help: "usage:\n  sshc vpn remove <name> [-y|--yes]\n\nRemove a profile, its secrets, its running route, and the bindings that named it.\n"},
		{Name: "rename", Help: "usage:\n  sshc vpn rename <name> <new-name> [--json]\n\nRename a profile. Its secrets and the bindings that named it move with it, and the running route under the old name is closed.\n"},
		{Name: "logs", Help: "usage:\n  sshc vpn logs <name> [--json]\n\nPrint what the sshc engine recorded while preparing the route, followed by the container's recent output, with every stored secret masked. This is where a route that will not come up explains itself.\n"},
		{Name: "up", Help: "usage:\n  sshc vpn up <name> [--json]\n\nOpen the route and wait until its relay is listening.\n"},
		{Name: "down", Help: "usage:\n  sshc vpn down <name> [--json]\n\nDisconnect the route. The connections that use it are closed as well, and Terminal does not reconnect them automatically.\n"},
		{Name: "proxy", Help: "usage:\n  sshc vpn proxy <name> <host> <port>\n\nPipe standard input and output to host:port through the route, for use as an OpenSSH ProxyCommand (sshc vpn proxy <name> %h %p) so that the host's own ssh, scp and git can use it.\n"},
		{Name: "bind", Help: "usage:\n  sshc vpn bind <alias> <name> [--json]\n\nReach one saved connection through the named profile.\n"},
		{Name: "unbind", Help: "usage:\n  sshc vpn unbind <alias> [--json]\n\nStop routing that connection through a VPN.\n"},
	}},
	{Name: "vault", Route: "vault", Help: "usage:\n  sshc vault status\n  sshc vault create\n  sshc vault unlock\n  sshc vault lock\n  sshc vault change-password\n", Actions: []Action{
		{Name: "status", Help: "usage:\n  sshc vault status\n\nDescribe the running engine and Vault.\n"},
		{Name: "create", Help: "usage:\n  sshc vault create\n\nCreate and unlock a new Vault.\n"},
		{Name: "unlock", Help: "usage:\n  sshc vault unlock\n\nUnlock the Vault in the running engine.\n"},
		{Name: "lock", Help: "usage:\n  sshc vault lock\n\nLock a password-protected Vault without closing SSH sessions. Passwordless Vaults remain unlocked.\n"},
		{Name: "change-password", Help: "usage:\n  sshc vault change-password\n\nChange the master password. The current password is checked before asking for a new one and is skipped for passwordless Vaults. Leave the new password and confirmation empty to use a passwordless Vault. A change signs every browser out.\n"},
	}},
	{Name: "version", Route: "version", Aliases: []string{"-v", "--version"}, Help: "usage:\n  sshc version\n\nPrint the version and target operating system/architecture.\n"},
	{Name: "help", Route: "help"},
	{Name: "completion", Route: "completion", Help: `usage:
  sshc completion bash|zsh|fish

Print a shell completion script. Host aliases for sshc ssh are read dynamically
from the same ~/.ssh/config and Include files as sshc itself.
`},
	{Name: "-h", Route: "help", Aliases: []string{"--help"}},
}

var Values = map[string][]string{
	"completion-shells":     {"bash", "zsh", "fish"},
	"encodings":             {"utf-8", "shift_jis", "euc-jp", "iso-2022-jp"},
	"wait-states":           {"connecting", "connected", "reconnecting", "exited"},
	"serial-options":        {"--json", "--non-interactive", "--require-output", "--encoding", "--baud", "--data-bits", "--parity", "--stop-bits", "--flow", "--dtr", "--rts", "--break", "--expect", "--read-for", "--timeout", "--settle", "--max-bytes", "--line-ending", "--script", "--help"},
	"telnet-options":        {"--non-interactive", "--require-output", "--encoding", "--connect-timeout", "--terminal-type", "--expect", "--read-for", "--timeout", "--settle", "--max-bytes", "--line-ending", "--script", "--json", "--help"},
	"sftp-options":          {"-r", "--recursive", "--overwrite", "--skip-existing", "--dry-run", "-j", "--jobs", "--split-size", "--split-jobs", "--chunk-size", "--max-depth", "--max-entries", "--max-total-size", "--json", "-y", "--yes", "--help"},
	"sftp-settings-options": {"--split-size", "--split-jobs", "--chunk-size", "--speed-limit", "--reconnect-attempts", "--json", "--help"},
}

const GlobalHelp = `usage:
  sshc                 start the engine if needed and open the UI
  sshc engine          start the engine in the foreground
                       --port <n>  listen there instead of the preferred port 54447
                       --replace   stop the running engine first, without asking
                       --background write logs without a terminal; used by services and background starts
  sshc ssh [<alias>]   choose a host, or connect to one from ~/.ssh/config
                       --list      print every concrete Host alias
  sshc ssh <alias> --non-interactive -- <command>
                       run an SSH command without an interactive terminal
  sshc completion bash|zsh|fish
                       print shell completion that includes SSH Host aliases
  sshc info <alias> [--json]
                       print the resolved SSH target without connecting
  sshc vpn [--json]    list VPN profiles and their routes
  sshc sync [--json]   print synchronization status from the running engine
  sshc sync setup      configure synchronization in an interactive terminal
  sshc sync push [--force] [--json]
  sshc sync pull [--force] [--json]
  sshc sync now [--json]
  sshc sync auto on|off [--json]
                       run or configure synchronization through the engine
  sshc terminal list [--json]
  sshc terminal show <session-id> [--json]
  sshc terminal read <session-id> [--cursor N] [--limit N] [--json]
  sshc terminal send <session-id> --text <text> [--no-enter] [--json]
  sshc terminal send <session-id> --snippet <id-or-name> [<variable>=<value>...] [--no-enter] [--json]
  sshc terminal snippets [--json]
  sshc terminal press <session-id> <key>... [--json]
  sshc terminal wait <session-id> --for <state> [--timeout D] [--json]
                       states: connecting, connected, reconnecting, exited
  sshc terminal create shell [options] [--json]
  sshc terminal create ssh <alias>|<user@host[:port]> [options] [--json]
                       options: --workspace --directory --profile (shell only)
                       created terminals go into the hidden agents workspace unless --workspace is given
  sshc terminal profiles [--json]
  sshc terminal rename <session-id> <title> [--json]
  sshc terminal rename <session-id> --auto [--json]
  sshc terminal move <session-id> [--workspace <id-or-name>] [--before <session-id>] [--json]
  sshc terminal close <session-id> [--allow-undo] [--json]
  sshc terminal undo-close <session-id> [--json]
  sshc terminal reconnect|stop-reconnect <session-id> [--json]
  sshc terminal forward <session-id> local|remote|dynamic <port> [<host:port>] [--json]
  sshc terminal stop-forward|retry-forward <session-id> <forward-id> [--json]
  sshc terminal restore [--list | --discard | --start-programs] [--json]
  sshc terminal waiting [--json]
  sshc terminal programs|directory <session-id> [--json]
  sshc terminal conversation <session-id> [--id | --before <cursor>] [--json]
  sshc terminal attach-image <session-id> <file> [--json]
                       inspect and control terminals owned by the running engine
  sshc workspace list [--json]
  sshc workspace create <name> [--hidden] [--json]
  sshc workspace rename <workspace> <name>|--auto [--json]
  sshc workspace hide|unhide <workspace> [--json]
  sshc workspace move <workspace> [--before <workspace>] [--json]
  sshc workspace delete <workspace> [-y|--yes]
                       manage the workspaces that group terminals in the sidebar
  sshc sftp get <alias> <remote-path> <local-path> [options]
  sshc sftp put <alias> <local-path> <remote-path> [options]
  sshc sftp settings [options]
                       transfer files through the running engine
                       split options: --split-size --split-jobs --chunk-size
                       shared settings: --speed-limit --reconnect-attempts
                       transfer options: -r --overwrite --skip-existing --dry-run --json -y
  sshc serial [--json]
                       list serial devices
  sshc serial <device> [options]
                       connect interactively to a serial device
                       options: --baud N --data-bits 5..8 --parity none|odd|even|mark|space
                                --stop-bits 1|1.5|2 --flow none|rtscts|xonxoff
                                --dtr on|off --rts on|off --break D --encoding NAME
  sshc telnet <host>[:port] [options]
                       connect interactively with unencrypted Telnet
                       options: --connect-timeout D --terminal-type TYPE --encoding NAME
  sshc serial <device> [options] --non-interactive --expect REGEX|--read-for D [automation] -- <text>
  sshc serial <device> [options] --non-interactive --script FILE|- [automation]
  sshc telnet <host>[:port] [options] --non-interactive --expect REGEX|--read-for D [automation] -- <text>
  sshc telnet <host>[:port] [options] --non-interactive --script FILE|- [automation]
                       send text and wait for --expect or --read-for
                       automation: --expect REGEX | --read-for D | --script FILE|-
                                   --timeout D --settle D --max-bytes N --line-ending MODE
                                   --require-output --json
                       encodings: utf-8, shift_jis, euc-jp, iso-2022-jp
  sshc open [--no-browser]
                       start the engine if needed, print a one-time UI URL and open it
                       --no-browser  print the URL without opening a browser
  sshc open <alias> [--no-browser]
                       open the sshc engine running on that SSH host through a relay on this machine
  sshc stop            stop the running engine and wait for it to exit
  sshc restart [-y]    restart the engine under its installed service, or in the background
  sshc status          print what the running engine is doing
                       --json      print it as JSON, for the shell
  sshc logs [-n <lines>]
                       print the last lines of the engine's log, wherever this machine keeps it
  sshc update [-y]     update an installation managed by Homebrew, install.sh or install.ps1
  sshc service install install and start a user service on Linux, macOS, or Windows
  sshc service status  print whether the managed service is active
  sshc service restart restart the active managed service after confirmation
  sshc service disable stop and remove the managed service
  sshc otp list        list saved one-time-password credentials
  sshc otp <name>      print previous, current, and next TOTP codes
  sshc otp add <name>  store a TOTP setup key in the unlocked vault
  sshc otp edit <name> replace a saved TOTP setup key
  sshc otp remove <name>
                       remove an unused saved TOTP credential
  sshc vault status    describe the running engine and vault
  sshc vault create    create and unlock a new vault
  sshc vault unlock    unlock the vault in the running engine
  sshc vault lock      lock a password-protected vault; keep SSH sessions
  sshc vault change-password
                       change the password of an unlocked vault
  sshc version         print the version, and what it was built for
  sshc help [<command> ...]
                       print all commands or help for one command

An option that takes a value accepts both --name value and --name=value.
A short name such as -j accepts only -j value. Giving an option twice is an error.

`

// sftpHelp は、分割転送の範囲と既定値を engine の定数から書く。engine の値を変えたときに
// ヘルプだけが古い値のまま残らないようにするためである。
func sftpHelp() string {
	return fmt.Sprintf(`usage:
  sshc sftp get <alias> <remote-path> <local-path> [options]
  sshc sftp put <alias> <local-path> <remote-path> [options]
  sshc sftp settings [options]

Transfer files through the running engine and its SSH/Vault configuration.
Remote paths must be absolute POSIX paths, or start with ~/ to count from the
directory the SFTP server logs you into (usually your home). Quote ~, as in
'~/logs', so that your shell does not replace it with the local home.

Options:
  -r, --recursive   copy directories recursively
  --overwrite       replace existing destination files after confirmation
  --skip-existing   leave existing destination files unchanged
  --dry-run         inspect the transfer plan without changing files
  -j, --jobs <n>    transfer up to 1..%d files in parallel (default 1)
  --split-size <MiB> split files at %d..%d MiB (engine default %d)
  --split-jobs <n>  use 1..%d streams per large file (put: engine default %d; get: 1 unless given)
  --chunk-size <MiB> split range size from %d..%d MiB (engine default %d)
  --max-depth <n>    recursive get depth limit (default 64; maximum 256)
  --max-entries <n>  recursive get item limit (default 10000; maximum 1000000)
  --max-total-size <MiB> recursive get total size limit (default 1024; maximum 8388608)
  --json            print one machine-readable result on stdout
  -y, --yes         skip the --overwrite confirmation
`,
		sftpcore.MaxTransferConcurrency,
		sftpcore.MinLargeFileThreshold>>20, sftpcore.MaxLargeFileThreshold>>20, sftpcore.DefaultLargeFileThreshold>>20,
		sftpcore.MaxLargeFileParallelism, sftpcore.DefaultLargeFileParallelism,
		sftpcore.MinLargeFileChunkBytes>>20, sftpcore.MaxLargeFileChunkBytes>>20, sftpcore.DefaultLargeFileChunkBytes>>20,
	)
}
