package vpn

import (
	"net/netip"
	"net/url"
	"regexp"
	"strings"
)

// tailscale backend。コンテナの中で tailscaled を動かし、tailnet に1台のマシンとして参加する。
//
// マシンの状態（node key）はメモリにだけ置く（tailscaled の --state=mem:）。コンテナを止めると
// 消え、tailnet には ephemeral のマシンとして登録されるので、止めたマシンは tailnet の一覧に
// 残らない。起動のたびに新しいマシンとして参加するので、Vault を同期した複数のマシンが同じ
// プロファイルを同時に使っても、同じマシンを取り合わない。
//
// 参加に使うキーは、認証キーか、OAuthクライアントのシークレットである。どちらも tailscale up
// の --auth-key が受け取る。OAuthクライアントのシークレットには期限が無く、tailscale が参加の
// たびに認証キーへ交換する。交換にはタグが要る。

// TailscaleSettings は、tailscale backend のシークレットでない設定である。
type TailscaleSettings struct {
	// Tags は、マシンに付けるタグ（`tag:名前`）である。OAuthクライアントのシークレットで参加する
	// ときは1つ以上要る。認証キーにタグが付いているなら空でよい。
	Tags []string
	// AcceptRoutes は、サブネットルーターが広告するルートを使うかである。tailnet のマシンでは
	// なく、その向こうのネットワークのマシンへ接続するときに使う。
	AcceptRoutes bool
	// LoginServer は、コントロールサーバーの URL である。空なら Tailscale のものを使う。
	// Headscale などを自分で動かしているときだけ書く。
	LoginServer string
}

// TailscaleSecrets は、tailscale backend のシークレットである。
type TailscaleSecrets struct {
	// AuthKey は、tailnet へ参加するキー（認証キーか、OAuthクライアントのシークレット）である。
	AuthKey string
}

const (
	// maxTailscaleTags は、1台のマシンに付けるタグの数の上限である。API の TailscaleProfile と
	// 同じ値にする。タグは ACL の宛先と送信元を分けるためのもので、1台に多くは付けない。
	maxTailscaleTags = 8
	// maxTailscaleTagLength は、タグ1つの長さの上限である。API の TailscaleProfile と同じ値に
	// する。
	maxTailscaleTagLength = 64

	tailscaleTagsField        = "tailscale.tags"
	tailscaleLoginServerField = "tailscale.loginServer"
	tailscaleAuthKeyField     = "secrets." + SecretKeyTailscaleAuthKey
)

// tailscaleOAuthSecretPrefix は、OAuthクライアントのシークレットの先頭である。tailscale は、
// この先頭の値を認証キーへ交換してから使う。
const tailscaleOAuthSecretPrefix = "tskey-client-"

// tailscaleOAuthAttributes は、OAuthクライアントのシークレットに付ける、交換で作る認証キーの
// 指定である。tailscale は `?` の後ろをこの指定として読む。
//
// ephemeral は、止めたマシンを tailnet の一覧に残さない。preauthorized は、マシンの承認が有効な
// tailnet で、管理者の承認を待たずに参加する。認証キーを作る権限を持つシークレットなので、
// 承認済みのマシンを作れる。
const tailscaleOAuthAttributes = "?ephemeral=true&preauthorized=true"

// tailscaleTagForm は、タグの書き方である（`tag:` と、英字で始まる英数字とハイフン）。
// タグは tailscale up の引数に入るので、この形のものだけを渡す。
var tailscaleTagForm = regexp.MustCompile(`^tag:[A-Za-z][A-Za-z0-9-]*$`)

// tailscaleLoginServerForm は、コントロールサーバーの URL の書き方である。http か https で、
// ホストは名前か IPv4 アドレス、あとはポートと単純なパスだけを書ける。tailscale up の引数に
// 入るので、空白、引用符、クエリを含む値は渡さない。画面の検査（web/src/vpn/
// vpnProfileRules.ts）と同じ式にする。
var tailscaleLoginServerForm = regexp.MustCompile(`^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~/-]*)?$`)

// tailscaleAuthKeyForm は、キーの書き方である（空白を含まない、印字できる ASCII）。
var tailscaleAuthKeyForm = regexp.MustCompile(`^[!-~]+$`)

// tailscaleAuthKeyAttributeMark は、キーに書けない字である。tailscale は、OAuthクライアントの
// シークレットの `?` の後ろを指定として読み、その中の baseURL でシークレットの送り先を
// 変えられる。指定は sshc が付けるので、キーには書かせない。
const tailscaleAuthKeyAttributeMark = "?"

// TailscaleResolver は、tailscaled が tailnet の名前（MagicDNS）に答えるアドレスである。
// プロファイルの DNS サーバーにこれを書くと、接続先を tailnet の名前で指定できる。
const TailscaleResolver = "100.100.100.100"

// tailscaleHostnamePrefix は、tailnet の一覧に出るマシンの名前の先頭である。
const tailscaleHostnamePrefix = "sshc"

type tailscaleBackend struct{}

func (tailscaleBackend) device() string { return "/dev/net/tun" }

// capabilities は、WireGuard と同じ権限（NET_ADMIN、NET_RAW、DAC_OVERRIDE）だけを渡す。
// tailscaled は、トンネルとルートを作るほかに権限を使わない。
func (tailscaleBackend) capabilities() []string { return wireGuardBackend{}.capabilities() }

func (tailscaleBackend) validateSettings(profile Profile) error {
	settings := profile.Tailscale
	if settings == nil {
		return fieldError(ErrSettings, "tailscale", ReasonRequired)
	}
	if len(settings.Tags) > maxTailscaleTags {
		return &FieldError{Kind: ErrSettings, Field: tailscaleTagsField, Reason: ReasonTooMany, Limit: maxTailscaleTags}
	}
	for _, tag := range settings.Tags {
		if err := validateLength(tailscaleTagsField, tag, maxTailscaleTagLength); err != nil {
			return err
		}
		if !tailscaleTagForm.MatchString(tag) {
			return fieldError(ErrSettings, tailscaleTagsField, ReasonFormat)
		}
	}
	return validateTailscaleLoginServer(settings.LoginServer)
}

func validateTailscaleLoginServer(loginServer string) error {
	if loginServer == "" {
		return nil
	}
	if err := validateLength(tailscaleLoginServerField, loginServer, maxServerLength); err != nil {
		return err
	}
	if !tailscaleLoginServerForm.MatchString(loginServer) {
		return fieldError(ErrSettings, tailscaleLoginServerField, ReasonFormat)
	}
	return nil
}

// validateSecrets は、キーを確かめ、キーの種類とプロファイルの設定が合っているかを見る。
//
// OAuthクライアントのシークレットは、タグが無いと認証キーへ交換できない。キーは Vault にしか
// 無いので、タグが要るかはここでしか確かめられない。
func (tailscaleBackend) validateSecrets(profile Profile, secrets Secrets) error {
	var stored TailscaleSecrets
	if secrets.Tailscale != nil {
		stored = *secrets.Tailscale
	}
	if err := requireSecret(tailscaleAuthKeyField, stored.AuthKey, maxSecretLength); err != nil {
		return err
	}
	if !tailscaleAuthKeyForm.MatchString(stored.AuthKey) ||
		strings.Contains(stored.AuthKey, tailscaleAuthKeyAttributeMark) {
		return fieldError(ErrSecrets, tailscaleAuthKeyField, ReasonFormat)
	}
	if isTailscaleOAuthSecret(stored.AuthKey) && (profile.Tailscale == nil || len(profile.Tailscale.Tags) == 0) {
		return fieldError(ErrSettings, tailscaleTagsField, ReasonRequired)
	}
	return nil
}

// isTailscaleOAuthSecret は、キーが OAuthクライアントのシークレットかを返す。
func isTailscaleOAuthSecret(authKey string) bool {
	return strings.HasPrefix(authKey, tailscaleOAuthSecretPrefix)
}

func (tailscaleBackend) writeAgentSection(request agentSectionRequest, document *agentDocument) error {
	settings := *request.profile.Tailscale
	document.Tailscale = &tailscaleDocument{
		AuthKey:         tailscaleAuthKeyArgument(request.secrets.Tailscale.AuthKey),
		AdvertiseTags:   strings.Join(settings.Tags, ","),
		Hostname:        tailscaleHostname(request.profile.Name),
		AcceptRoutes:    settings.AcceptRoutes,
		LoginServer:     settings.LoginServer,
		LoginServerName: tailscaleLoginServerName(settings.LoginServer),
	}
	return nil
}

// tailscaleAuthKeyArgument は、tailscale up の --auth-key が読む値を作る。
func tailscaleAuthKeyArgument(authKey string) string {
	if isTailscaleOAuthSecret(authKey) {
		return authKey + tailscaleOAuthAttributes
	}
	return authKey
}

// tailscaleHostname は、tailnet の一覧に出るマシンの名前を、プロファイル名から作る。
//
// プロファイル名には空白や日本語も使える。マシンの名前は DNS のラベルになるので、英数字と
// ハイフン以外をハイフンに直す。使える字が残らなければ、先頭の語だけにする。
func tailscaleHostname(profileName string) string {
	var label strings.Builder
	for _, character := range strings.ToLower(profileName) {
		if isASCIIAlphanumeric(character) {
			label.WriteRune(character)
			continue
		}
		if text := label.String(); text != "" && !strings.HasSuffix(text, "-") {
			label.WriteByte('-')
		}
	}
	suffix := strings.TrimSuffix(label.String(), "-")
	if suffix == "" {
		return tailscaleHostnamePrefix
	}
	hostname := tailscaleHostnamePrefix + "-" + suffix
	if len(hostname) > maxHostLabelLength {
		hostname = strings.TrimSuffix(hostname[:maxHostLabelLength], "-")
	}
	return hostname
}

// tailscaleLoginServerName は、コントロールサーバーの URL のホストが名前なら、その名前を返す。
// アドレスで書いてあるか、URL が無ければ空を返す。
//
// agent は、接続先を VPN の中の DNS サーバーだけで名前解決するよう、コンテナの DNS を
// 書き換える。そのあとも tailscaled がコントロールサーバーへ接続し直せるよう、agent は
// 書き換える前にこの名前を名前解決して控える。Tailscale のコントロールサーバーは、
// tailscaled が DNS に頼らずに探せるので、控えは要らない。
func tailscaleLoginServerName(loginServer string) string {
	parsed, err := url.Parse(loginServer)
	if err != nil {
		return ""
	}
	host := parsed.Hostname()
	if _, err := netip.ParseAddr(host); err == nil {
		return ""
	}
	return host
}

func (tailscaleBackend) secretValues(secrets Secrets) []string {
	if secrets.Tailscale == nil {
		return nil
	}
	return []string{secrets.Tailscale.AuthKey}
}

func (tailscaleBackend) waitsForApproval(Profile) bool { return false }

func (tailscaleBackend) ownSecrets(_ Profile, secrets Secrets) Secrets {
	return Secrets{Tailscale: secrets.Tailscale}
}

// tailscaleDocument は、agent が tailnet へ参加するのに要るものである。
type tailscaleDocument struct {
	// AuthKey は、tailscale up の --auth-key が読む値である。agent はファイルに置いて渡し、
	// 引数には載せない。
	AuthKey string `json:"authKey"`
	// AdvertiseTags は、マシンに付けるタグをカンマで区切ったものである。空なら付けない。
	AdvertiseTags string `json:"advertiseTags,omitempty"`
	// Hostname は、tailnet の一覧に出るマシンの名前である。
	Hostname     string `json:"hostname"`
	AcceptRoutes bool   `json:"acceptRoutes,omitempty"`
	// LoginServer は、コントロールサーバーの URL である。空なら Tailscale のものを使う。
	LoginServer string `json:"loginServer,omitempty"`
	// LoginServerName は、agent が DNS を書き換える前に名前解決して控える、コントロール
	// サーバーの名前である。空なら控えない。
	LoginServerName string `json:"loginServerName,omitempty"`
}
