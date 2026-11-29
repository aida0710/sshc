package httpserver

import (
	"sshc/internal/application"
	"sshc/internal/vpn"
	"sshc/internal/vpnrefusal"
)

// VPN の API の本文の形である。CLI も同じ型で読み書きする。形を二か所に持つと、
// 片方だけに項目が増えたときに、未知の項目を許さない読み手が壊れる。

// VPNUnavailable は、このマシンで VPN ルートを使えない理由の語である。
type VPNUnavailable string

const (
	// VPNDockerMissing は、docker のコマンドが見つからないことを表す。
	VPNDockerMissing VPNUnavailable = vpnrefusal.CodeDockerMissing
	// VPNDockerNotRunning は、Docker が動いていないことを表す。
	VPNDockerNotRunning VPNUnavailable = vpnrefusal.CodeDockerNotRunning
)

// VPNOverview は、保存済みのプロファイルと、それぞれのいまの状態である。
type VPNOverview struct {
	Available bool `json:"available"`
	// Unavailable は、使えないときの理由の語である。
	Unavailable VPNUnavailable `json:"unavailable,omitempty"`
	// Detail は、使えないときの docker の生の文である。訳さずに添えるだけにする。
	Detail   string             `json:"detail,omitempty"`
	Profiles []VPNProfileStatus `json:"profiles"`
	// Checking は、ルートの状態（と、このマシンでルートを作れるか）をまだ確かめていない
	// ことを表す。docker を待たずに答えたときだけ真になる。
	Checking bool `json:"checking"`
}

// VPNProfileStatus は、プロファイルひとつと、そのルートのいまの状態である。
type VPNProfileStatus struct {
	Profile application.VPNProfile `json:"profile"`
	Running bool                   `json:"running"`
	// RelaySocket は、中継のソケットの場所である。開いていなければ空になる。
	RelaySocket string   `json:"relaySocket"`
	Connections []string `json:"connections"`
	// Tunnel は、コンテナの中のトンネルの様子である。ルートが無ければ省略する。
	Tunnel *VPNTunnel `json:"tunnel,omitempty"`
	// Phase は、いまルートを用意している段階である。用意していなければ空。
	Phase vpn.StartPhase `json:"phase,omitempty"`
	// OpenConnections は、いまこのルートを通っている接続の数である。画面は、ルートを
	// 切断する前に、これらの接続も切れることを確かめる。
	OpenConnections int `json:"openConnections"`
}

// VPNTunnel は、コンテナの中のトンネルの様子である。
type VPNTunnel struct {
	Interface string `json:"interface,omitempty"`
	Address   string `json:"address,omitempty"`
	Since     string `json:"since,omitempty"`
	Backend   string `json:"backend,omitempty"`
}

// VPNLogs は、コンテナの直近のログを、シークレットを伏せたものである。
type VPNLogs struct {
	Lines string `json:"lines"`
}

// VPNProfileRequest は、プロファイルの保存要求である。シークレットは省略できる。
type VPNProfileRequest struct {
	Profile application.VPNProfile `json:"profile"`
	Secrets *vpn.SecretsDocument   `json:"secrets,omitempty"`
}

// VPNRenameRequest は、プロファイルの改名要求である。
type VPNRenameRequest struct {
	Name string `json:"name"`
}

// VPNBindingRequest は、接続が通るプロファイルを決める要求である。
type VPNBindingRequest struct {
	Alias   string `json:"alias"`
	Profile string `json:"profile"`
}
