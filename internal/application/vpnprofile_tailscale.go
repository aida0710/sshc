package application

import "sshc/internal/vpn"

// TailscaleProfile は、tailscale backend のシークレットでない設定である。tailnet へ参加する
// キーは Vault にある。
type TailscaleProfile struct {
	// Tags は、マシンに付けるタグ（`tag:名前`）である。OAuthクライアントのシークレットで参加する
	// ときは1つ以上要る。
	Tags []string `json:"tags,omitempty"`
	// AcceptRoutes は、サブネットルーターが広告するルートを使うかである。
	AcceptRoutes bool `json:"acceptRoutes,omitempty"`
	// LoginServer は、コントロールサーバーの URL である。空なら Tailscale のものを使う。
	LoginServer string `json:"loginServer,omitempty"`
}

// tailscaleSettings は、保存形式を internal/vpn の設定へ直す。
func (stored TailscaleProfile) tailscaleSettings() *vpn.TailscaleSettings {
	return &vpn.TailscaleSettings{
		Tags:         append([]string(nil), stored.Tags...),
		AcceptRoutes: stored.AcceptRoutes,
		LoginServer:  stored.LoginServer,
	}
}
