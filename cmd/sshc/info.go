package main

import (
	"fmt"
	"io"
	"strings"

	"sshc/internal/app"
	"sshc/internal/sshclient"
	"sshc/internal/validate"
)

const infoSchemaVersion = 1

const safeInfoNoticeDetail = "this setting is recognized but not applied exactly; use an interactive connection for details"

type infoDestination struct {
	HostName string `json:"hostName"`
	User     string `json:"user"`
	Port     string `json:"port"`
}

type infoHop struct {
	Alias                  string          `json:"alias"`
	Destination            infoDestination `json:"destination"`
	IdentityFiles          []string        `json:"identityFiles"`
	IdentitiesOnly         bool            `json:"identitiesOnly"`
	ProxyCommandConfigured bool            `json:"proxyCommandConfigured"`
}

type infoNotice struct {
	Keyword string `json:"keyword"`
	Detail  string `json:"detail"`
}

type infoDocument struct {
	SchemaVersion              int             `json:"schemaVersion"`
	Alias                      string          `json:"alias"`
	Destination                infoDestination `json:"destination"`
	IdentityFiles              []string        `json:"identityFiles"`
	IdentitiesOnly             bool            `json:"identitiesOnly"`
	ProxyJump                  []infoHop       `json:"proxyJump"`
	ProxyCommandConfigured     bool            `json:"proxyCommandConfigured"`
	Encoding                   string          `json:"encoding"`
	AuthenticationMethods      []string        `json:"authenticationMethods"`
	RequestTTY                 string          `json:"requestTTY"`
	StrictHostKeyChecking      string          `json:"strictHostKeyChecking"`
	ConnectTimeoutSeconds      int64           `json:"connectTimeoutSeconds"`
	ServerAliveIntervalSeconds int64           `json:"serverAliveIntervalSeconds"`
	ServerAliveCountMax        int             `json:"serverAliveCountMax"`
	AgentForward               bool            `json:"agentForward"`
	// VPN は、この接続が通るVPNプロファイルの名前である。空なら通らない。
	VPN     string       `json:"vpn"`
	Notices []infoNotice `json:"notices"`
}

func runInfo(alias, home string, asJSON bool, stdout, stderr io.Writer) int {
	failed := func(kind, message string, exit int) int {
		if asJSON {
			_ = writeCommandFailure(stdout, commandFailure{Kind: kind})
			return exit
		}
		fmt.Fprintln(stderr, message)
		return exit
	}
	if err := validate.Alias(alias); err != nil {
		return failed("invalid_alias", fmt.Sprintf("sshc: %q is not an alias this can describe", alias), 2)
	}
	// info は接続しない。解決した設定を見せるだけなので、ルートもシークレットも要らない。
	connection, err := app.NewCLIConnection(app.CLIConnectionOptions{Home: home})
	if err != nil {
		return failed("ssh_config_unreadable", "sshc: could not read the SSH configuration", 1)
	}
	target, err := connection.Resolve(alias)
	if err != nil {
		// Resolver errors can contain user-authored ProxyCommand or SetEnv text.
		// Those values are intentionally outside the info allowlist.
		return failed("unresolvable_target", fmt.Sprintf("sshc: could not resolve %q as an SSH target", alias), 1)
	}
	document := describeInfoTarget(target)
	if asJSON {
		if err := writeCommandSuccess(stdout, document); err != nil {
			fmt.Fprintln(stderr, "sshc: could not encode the resolved SSH target")
			return exitFailure
		}
		return 0
	}
	writeInfo(stdout, document)
	return 0
}

func describeInfoTarget(target sshclient.Target) infoDocument {
	document := infoDocument{
		SchemaVersion:              infoSchemaVersion,
		Alias:                      target.Alias,
		Destination:                describeInfoDestination(target),
		IdentityFiles:              append([]string{}, target.Identities...),
		IdentitiesOnly:             target.IdentitiesOnly,
		ProxyJump:                  make([]infoHop, 0),
		ProxyCommandConfigured:     target.ProxyCommand != "",
		Encoding:                   string(target.Encoding),
		AuthenticationMethods:      append([]string{}, target.Methods.Order()...),
		RequestTTY:                 target.RequestTTY,
		StrictHostKeyChecking:      target.Strict,
		ConnectTimeoutSeconds:      int64(target.Timeout.Seconds()),
		ServerAliveIntervalSeconds: int64(target.KeepAlive.Seconds()),
		ServerAliveCountMax:        target.KeepAliveMax,
		AgentForward:               target.AgentForward,
		VPN:                        target.VPN,
		Notices:                    make([]infoNotice, 0, len(target.Notices)),
	}
	for _, jump := range target.JumpRoute() {
		document.ProxyJump = append(document.ProxyJump, infoHop{
			Alias:                  jump.Alias,
			Destination:            describeInfoDestination(jump),
			IdentityFiles:          append([]string{}, jump.Identities...),
			IdentitiesOnly:         jump.IdentitiesOnly,
			ProxyCommandConfigured: jump.ProxyCommand != "",
		})
	}
	for _, notice := range target.Notices {
		// Some connection-time notices quote a malformed forwarding value. info is
		// an agent-safe allowlist, so retain the recognized keyword but never copy
		// user-authored notice text into either output format.
		document.Notices = append(document.Notices, infoNotice{
			Keyword: notice.Keyword,
			Detail:  safeInfoNoticeDetail,
		})
	}
	return document
}

func describeInfoDestination(target sshclient.Target) infoDestination {
	return infoDestination{HostName: target.HostName, User: target.User, Port: target.Port}
}

func writeInfo(out io.Writer, document infoDocument) {
	rows := [][2]string{
		{"alias", document.Alias},
		{"host", document.Destination.HostName},
		{"user", document.Destination.User},
		{"port", document.Destination.Port},
		{"encoding", document.Encoding},
		{"identities only", fmt.Sprintf("%t", document.IdentitiesOnly)},
		{"proxy command", configuredWord(document.ProxyCommandConfigured)},
		{"authentication", strings.Join(document.AuthenticationMethods, ", ")},
		{"request tty", defaultWord(document.RequestTTY)},
		{"strict host key", defaultWord(document.StrictHostKeyChecking)},
		{"connect timeout", connectTimeoutWord(document.ConnectTimeoutSeconds)},
		{"server alive", fmt.Sprintf("%ds × %d", document.ServerAliveIntervalSeconds, document.ServerAliveCountMax)},
		{"agent forwarding", fmt.Sprintf("%t", document.AgentForward)},
		{"vpn", vpnWord(document.VPN)},
	}
	for _, identity := range document.IdentityFiles {
		rows = append(rows, [2]string{"identity", identity})
	}
	for _, jump := range document.ProxyJump {
		rows = append(rows, [2]string{"proxy jump", fmt.Sprintf("%s (%s@%s:%s)",
			jump.Alias, jump.Destination.User, jump.Destination.HostName, jump.Destination.Port)})
	}
	for _, notice := range document.Notices {
		rows = append(rows, [2]string{"notice " + notice.Keyword, notice.Detail})
	}
	width := 0
	for _, row := range rows {
		if len(row[0]) > width {
			width = len(row[0])
		}
	}
	for _, row := range rows {
		fmt.Fprintf(out, "%-*s  %s\n", width, safeTerminalCell(row[0]), safeTerminalCell(row[1]))
	}
}

func configuredWord(configured bool) string {
	if configured {
		return "configured (value hidden)"
	}
	return "not configured"
}

// vpnWord は、通るVPNルートの名前である。シークレットではないので、そのまま見せる。
func vpnWord(profile string) string {
	if profile == "" {
		return "not configured"
	}
	return profile
}

// connectTimeoutWord は、接続を待つ時間である。書かれていない（0）ときは、接続に使う既定の時間を、既定と分かる形で
// 出す。--json の値は、書かれた秒数のままにする。
func connectTimeoutWord(seconds int64) string {
	if seconds == 0 {
		return fmt.Sprintf("%s (default)", sshclient.DefaultTimeout)
	}
	return fmt.Sprintf("%ds", seconds)
}

func defaultWord(value string) string {
	if value == "" {
		return "default"
	}
	return value
}
