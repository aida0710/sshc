// Package vpn は、選んだSSH接続だけを専用のVPNへ通すルートを用意する。
//
// ホストのデフォルトルートもDNSも変えない。VPNはプロファイルごとのコンテナの中だけに
// 存在し、engineは接続1本ごとにそのコンテナの中の中継を起動して接続する。SSHの
// ハンドシェイク・認証・ホスト鍵の照合はengineが行うので、鍵もVaultもコンテナへは
// 渡らない。
package vpn

import (
	"fmt"
	"net"
	"reflect"
)

// Endpoint は、host と port の組である。
type Endpoint struct {
	Host string
	Port int
}

// Address は、接続先の表記を返す。
func (endpoint Endpoint) Address() string {
	return net.JoinHostPort(endpoint.Host, fmt.Sprint(endpoint.Port))
}

// Profile は、ひとつのVPNルートである。
//
// 接続先は持たない。接続先は、このプロファイルを付けた接続の HostName と Port で
// 決まり、接続のたびに Destination で確かめる。
//
// backend ごとの節は、Backend に合うものひとつだけを持つ。
type Profile struct {
	Name    string
	Backend BackendName
	// DNS は、VPNの中で接続先を名前解決するDNSサーバーである（IPv4）。このルートの
	// 中だけで使い、ホストのDNSもコンテナの既定のDNSも変えない。
	DNS         []string
	WireGuard   *WireGuardSettings
	L2TP        *L2TPSettings
	OpenConnect *OpenConnectSettings
	OpenVPN     *OpenVPNSettings
	IKEv2       *IKEv2Settings
	Tailscale   *TailscaleSettings
}

// sameRouteAs は、この設定がもう一方と同じルートを作るかを返す。
//
// 設定が変わったコンテナは作り直す。古い設定のまま接続し続けると、ユーザーが直した
// 先へ行かない。
func (profile Profile) sameRouteAs(other Profile) bool {
	return reflect.DeepEqual(profile.normalized(), other.normalized())
}

// normalized は、意味の同じ書き方をひとつに揃える。DNS の nil と空の並びは同じ
// 「DNS を使わない」である。
func (profile Profile) normalized() Profile {
	if len(profile.DNS) == 0 {
		profile.DNS = nil
	}
	return profile
}

// Validate は、このプロファイルでルートを作れるかを確かめる。
func (profile Profile) Validate() error {
	if err := validateProfileName(profile.Name); err != nil {
		return err
	}
	chosen, err := backendFor(profile.Backend)
	if err != nil {
		return err
	}
	if err := validateResolvers(profile.DNS); err != nil {
		return err
	}
	if field := profile.foreignSection(); field != "" {
		return fieldError(ErrSettings, field, ReasonUnexpected)
	}
	return chosen.validateSettings(profile)
}

// foreignSection は、Backend と違う backend の節があれば、その名前を返す。
//
// 別の節が残っていると、作り直すかどうかの判断と、画面に出す設定が、使っていない
// 値に引きずられる。
func (profile Profile) foreignSection() string {
	sections := []struct {
		backend BackendName
		field   string
		present bool
	}{
		{WireGuard, "wireguard", profile.WireGuard != nil},
		{L2TPIPsec, "l2tp", profile.L2TP != nil},
		{OpenConnect, "openconnect", profile.OpenConnect != nil},
		{OpenVPN, "openvpn", profile.OpenVPN != nil},
		{IKEv2, "ikev2", profile.IKEv2 != nil},
		{Tailscale, "tailscale", profile.Tailscale != nil},
	}
	for _, section := range sections {
		if section.present && section.backend != profile.Backend {
			return section.field
		}
	}
	return ""
}

// OwnSecrets は、secrets のうち、このプロファイルの backend の節だけを残した写しを
// 返す。方式を切り替えたあとに、使わなくなった方式のシークレットを Vault に残さない。
// このバージョンの知らない backend なら、何も残さない。
func (profile Profile) OwnSecrets(secrets Secrets) Secrets {
	chosen, err := backendFor(profile.Backend)
	if err != nil {
		return Secrets{}
	}
	return chosen.ownSecrets(profile, secrets)
}

// ValidateSecrets は、このbackendが要るシークレットが揃っているかを確かめる。
func (profile Profile) ValidateSecrets(secrets Secrets) error {
	chosen, err := backendFor(profile.Backend)
	if err != nil {
		return err
	}
	return chosen.validateSecrets(profile, secrets)
}

// WaitsForApproval は、このルートが人の承認を待つかを返す。
func (profile Profile) WaitsForApproval() bool {
	chosen, err := backendFor(profile.Backend)
	return err == nil && chosen.waitsForApproval(profile)
}
