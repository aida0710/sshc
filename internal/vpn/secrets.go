package vpn

import (
	"encoding/json"
	"fmt"
)

// シークレットは、プロファイルひとつにつき一件の記録として Vault に置く。シークレットは同時に
// 作られ、同時に回し、同時に消えるので、backend ごとに分けて持つと、プロファイルを
// 作る・改名する・消すたびに複数件の整合を取ることになる。
//
// 記録の JSON のキーは、足すことはあっても、意味を変えない。Vault はマシンのあいだで同期され、
// 別のバージョンの sshc が同じ記録を読む。Go の型との対応は、この file の Encode と Decode に
// 閉じる。

// Secrets は、プロファイルのシークレットである。Vaultから読み、標準入力でコンテナへ渡す。
//
// 使うのは、そのプロファイルの backend の節だけである。
type Secrets struct {
	WireGuard   *WireGuardSecrets
	L2TP        *L2TPSecrets
	OpenConnect *OpenConnectSecrets
	OpenVPN     *OpenVPNSecrets
	IKEv2       *IKEv2Secrets
	Tailscale   *TailscaleSecrets
}

// L2TPSecrets は、l2tp_ipsec backend のシークレットである。
type L2TPSecrets struct {
	// Password は、VPNのユーザーのパスワードである。
	Password string
	// PreSharedKey は、IPsecの事前共有鍵である。
	PreSharedKey string
}

// OpenConnectSecrets は、openconnect backend のシークレットである。
type OpenConnectSecrets struct {
	Password string
	// TOTPSecret は、二要素認証のコードを作るシークレットである（base32 または otpauth URI）。
	// SecondFactor が totp のときだけ使う。
	TOTPSecret string
}

// 記録と API の本文で使う、シークレットひとつずつの JSON のキーである。CLI はシークレットを Go の
// 文字列にせずに本文を組み立てるので、型ではなくキーの名前を共有する。
const (
	// SecretKeyWireGuardConfig は、WireGuard の設定ファイル（鍵を含む本文）である。
	SecretKeyWireGuardConfig       = "wireguardConfig"
	SecretKeyL2TPPassword          = "l2tpPassword"
	SecretKeyIPsecPSK              = "ipsecPsk"
	SecretKeyOpenConnectPassword   = "openconnectPassword"
	SecretKeyOpenConnectTOTPSecret = "openconnectTotpSecret"
	SecretKeyOpenVPNConfig         = "openvpnConfig"
	SecretKeyOpenVPNPassword       = "openvpnPassword"
	SecretKeyIKEv2Password         = "ikev2Password"
	SecretKeyIKEv2PSK              = "ikev2Psk"
	// SecretKeyTailscaleAuthKey は、tailnet へ参加するキー（認証キーか、OAuthクライアントの
	// シークレット）である。
	SecretKeyTailscaleAuthKey = "tailscaleAuthKey"
)

// SecretsDocument は、シークレットの JSON の形である。Vault の記録と、保存要求の本文が
// この形を使う。空の項目は「値が無い」を表す。
type SecretsDocument struct {
	WireGuardConfig       string `json:"wireguardConfig,omitempty"`
	L2TPPassword          string `json:"l2tpPassword,omitempty"`
	IPsecPSK              string `json:"ipsecPsk,omitempty"`
	OpenConnectPassword   string `json:"openconnectPassword,omitempty"`
	OpenConnectTOTPSecret string `json:"openconnectTotpSecret,omitempty"`
	OpenVPNConfig         string `json:"openvpnConfig,omitempty"`
	OpenVPNPassword       string `json:"openvpnPassword,omitempty"`
	IKEv2Password         string `json:"ikev2Password,omitempty"`
	IKEv2PSK              string `json:"ikev2Psk,omitempty"`
	TailscaleAuthKey      string `json:"tailscaleAuthKey,omitempty"`
}

// Secrets は、JSON の形を backend ごとの型へ直す。値のある backend の節だけを作る。
func (document SecretsDocument) Secrets() Secrets {
	var secrets Secrets
	if document.WireGuardConfig != "" {
		secrets.WireGuard = &WireGuardSecrets{Config: document.WireGuardConfig}
	}
	if document.L2TPPassword != "" || document.IPsecPSK != "" {
		secrets.L2TP = &L2TPSecrets{Password: document.L2TPPassword, PreSharedKey: document.IPsecPSK}
	}
	if document.OpenConnectPassword != "" || document.OpenConnectTOTPSecret != "" {
		secrets.OpenConnect = &OpenConnectSecrets{
			Password: document.OpenConnectPassword, TOTPSecret: document.OpenConnectTOTPSecret,
		}
	}
	if document.OpenVPNConfig != "" || document.OpenVPNPassword != "" {
		secrets.OpenVPN = &OpenVPNSecrets{Config: document.OpenVPNConfig, Password: document.OpenVPNPassword}
	}
	if document.IKEv2Password != "" || document.IKEv2PSK != "" {
		secrets.IKEv2 = &IKEv2Secrets{Password: document.IKEv2Password, PreSharedKey: document.IKEv2PSK}
	}
	if document.TailscaleAuthKey != "" {
		secrets.Tailscale = &TailscaleSecrets{AuthKey: document.TailscaleAuthKey}
	}
	return secrets
}

// Document は、backend ごとの型を JSON の形へ直す。
func (secrets Secrets) Document() SecretsDocument {
	var document SecretsDocument
	if secrets.WireGuard != nil {
		document.WireGuardConfig = secrets.WireGuard.Config
	}
	if secrets.L2TP != nil {
		document.L2TPPassword = secrets.L2TP.Password
		document.IPsecPSK = secrets.L2TP.PreSharedKey
	}
	if secrets.OpenConnect != nil {
		document.OpenConnectPassword = secrets.OpenConnect.Password
		document.OpenConnectTOTPSecret = secrets.OpenConnect.TOTPSecret
	}
	if secrets.OpenVPN != nil {
		document.OpenVPNConfig = secrets.OpenVPN.Config
		document.OpenVPNPassword = secrets.OpenVPN.Password
	}
	if secrets.IKEv2 != nil {
		document.IKEv2Password = secrets.IKEv2.Password
		document.IKEv2PSK = secrets.IKEv2.PreSharedKey
	}
	if secrets.Tailscale != nil {
		document.TailscaleAuthKey = secrets.Tailscale.AuthKey
	}
	return document
}

// EncodeSecrets は、Vault へ保存する一件ぶんの記録を作る。
func EncodeSecrets(secrets Secrets) (string, error) {
	encoded, err := json.Marshal(secrets.Document())
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

// DecodeSecrets は、Vault から読んだ記録を戻す。
func DecodeSecrets(stored string) (Secrets, error) {
	var document SecretsDocument
	if err := json.Unmarshal([]byte(stored), &document); err != nil {
		return Secrets{}, fmt.Errorf("%w: %w", ErrSecrets, err)
	}
	return document.Secrets(), nil
}
