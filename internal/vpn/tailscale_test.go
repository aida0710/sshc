package vpn

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"
)

// tailscaleOAuthSecret は、OAuthクライアントのシークレットの形をした、テスト用の値である。
const tailscaleOAuthSecret = "tskey-client-kFixture-fixturefixturefixture"

// tailscaleAuthKey は、認証キーの形をした、テスト用の値である。
const tailscaleAuthKey = "tskey-auth-kFixture-fixturefixturefixture"

func tailscaleProfile() Profile {
	return Profile{
		Name:      "office",
		Backend:   Tailscale,
		DNS:       []string{"100.100.100.100"},
		Tailscale: &TailscaleSettings{Tags: []string{"tag:sshc"}},
	}
}

func tailscaleSecrets(authKey string) Secrets {
	return Secrets{Tailscale: &TailscaleSecrets{AuthKey: authKey}}
}

// tailscaleDocumentOf は、コンテナへ渡す設定のうち、Tailscale の節を返す。
func tailscaleDocumentOf(t *testing.T, profile Profile, secrets Secrets) tailscaleDocument {
	t.Helper()
	encoded, err := newAgentDocument(profile, secrets, time.Now())
	if err != nil {
		t.Fatalf("newAgentDocument = %v", err)
	}
	var document agentDocument
	if err := json.Unmarshal([]byte(encoded), &document); err != nil {
		t.Fatal(err)
	}
	if document.Tailscale == nil {
		t.Fatalf("Tailscale の節が無い: %s", encoded)
	}
	return *document.Tailscale
}

// タグ付きの認証キーなら、プロファイルにタグが無くても参加できる。
func TestATailscaleProfileIsAcceptedWithEitherKindOfKey(t *testing.T) {
	withoutTags := tailscaleProfile()
	withoutTags.Tailscale.Tags = nil
	for _, test := range []struct {
		name    string
		profile Profile
		authKey string
	}{
		{"OAuthクライアントのシークレットとタグ", tailscaleProfile(), tailscaleOAuthSecret},
		{"認証キーとタグ", tailscaleProfile(), tailscaleAuthKey},
		{"認証キーだけ", withoutTags, tailscaleAuthKey},
	} {
		t.Run(test.name, func(t *testing.T) {
			if err := test.profile.Validate(); err != nil {
				t.Fatalf("Validate = %v", err)
			}
			if err := test.profile.ValidateSecrets(tailscaleSecrets(test.authKey)); err != nil {
				t.Fatalf("ValidateSecrets = %v", err)
			}
		})
	}
}

// 断る理由は、項目と理由の語で返す。画面と CLI はそれを項目の横に出す。
func TestTailscaleSettingsAreRefusedWithTheFieldAndTheReason(t *testing.T) {
	for _, test := range []struct {
		name   string
		change func(*Profile)
		field  string
		reason Reason
	}{
		{"節が無い", func(profile *Profile) { profile.Tailscale = nil }, "tailscale", ReasonRequired},
		{"タグに tag: が無い", func(profile *Profile) { profile.Tailscale.Tags = []string{"sshc"} },
			"tailscale.tags", ReasonFormat},
		{"タグがオプションの形をしている", func(profile *Profile) { profile.Tailscale.Tags = []string{"tag:-oProxy"} },
			"tailscale.tags", ReasonFormat},
		{"タグにカンマがある", func(profile *Profile) { profile.Tailscale.Tags = []string{"tag:a,tag:b"} },
			"tailscale.tags", ReasonFormat},
		{"タグが長すぎる", func(profile *Profile) {
			profile.Tailscale.Tags = []string{"tag:" + strings.Repeat("a", maxTailscaleTagLength)}
		}, "tailscale.tags", ReasonTooLong},
		{"タグが多すぎる", func(profile *Profile) {
			profile.Tailscale.Tags = slices.Repeat([]string{"tag:sshc"}, maxTailscaleTags+1)
		}, "tailscale.tags", ReasonTooMany},
		{"コントロールサーバーが URL ではない", func(profile *Profile) { profile.Tailscale.LoginServer = "headscale.example.jp" },
			"tailscale.loginServer", ReasonFormat},
		{"コントロールサーバーに空白がある", func(profile *Profile) {
			profile.Tailscale.LoginServer = "https://headscale.example.jp --accept-routes"
		}, "tailscale.loginServer", ReasonFormat},
		{"コントロールサーバーにクエリがある", func(profile *Profile) {
			profile.Tailscale.LoginServer = "https://headscale.example.jp/?key=value"
		}, "tailscale.loginServer", ReasonFormat},
	} {
		t.Run(test.name, func(t *testing.T) {
			profile := tailscaleProfile()
			test.change(&profile)

			err := profile.Validate()

			var refused *FieldError
			if !errors.As(err, &refused) || refused.Field != test.field || refused.Reason != test.reason {
				t.Fatalf("Validate = %v, want %s: %s", err, test.field, test.reason)
			}
		})
	}
}

func TestATailscaleKeyIsRefusedWithTheFieldAndTheReason(t *testing.T) {
	withoutTags := tailscaleProfile()
	withoutTags.Tailscale.Tags = nil
	for _, test := range []struct {
		name    string
		profile Profile
		authKey string
		kind    error
		field   string
		reason  Reason
	}{
		{"キーが無い", tailscaleProfile(), "", ErrSecrets, "secrets.tailscaleAuthKey", ReasonRequired},
		{"キーに空白がある", tailscaleProfile(), "tskey-auth-k Fixture", ErrSecrets, "secrets.tailscaleAuthKey", ReasonFormat},
		{"キーに改行がある", tailscaleProfile(), tailscaleAuthKey + "\n", ErrSecrets, "secrets.tailscaleAuthKey", ReasonFormat},
		// tailscale は ? の後ろを指定として読み、baseURL でシークレットの送り先を変えられる。
		{"キーが送り先を指定している", tailscaleProfile(), tailscaleOAuthSecret + "?baseURL=https://example.jp",
			ErrSecrets, "secrets.tailscaleAuthKey", ReasonFormat},
		{"キーが長すぎる", tailscaleProfile(), strings.Repeat("k", maxSecretLength+1),
			ErrSettings, "secrets.tailscaleAuthKey", ReasonTooLong},
		{"OAuthクライアントのシークレットなのにタグが無い", withoutTags, tailscaleOAuthSecret,
			ErrSettings, "tailscale.tags", ReasonRequired},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := test.profile.ValidateSecrets(tailscaleSecrets(test.authKey))

			var refused *FieldError
			if !errors.As(err, &refused) || refused.Field != test.field || refused.Reason != test.reason {
				t.Fatalf("ValidateSecrets = %v, want %s: %s", err, test.field, test.reason)
			}
			if !errors.Is(err, test.kind) {
				t.Fatalf("ValidateSecrets = %v, want %v", err, test.kind)
			}
		})
	}
}

// OAuthクライアントのシークレットは、止めたマシンを tailnet に残さず、承認を待たない認証キーへ
// 交換させる。認証キーは、作ったときの指定のまま使う。
func TestOnlyAnOAuthSecretIsGivenTheKeyAttributes(t *testing.T) {
	fromSecret := tailscaleDocumentOf(t, tailscaleProfile(), tailscaleSecrets(tailscaleOAuthSecret))
	if want := tailscaleOAuthSecret + "?ephemeral=true&preauthorized=true"; fromSecret.AuthKey != want {
		t.Errorf("OAuthクライアントのシークレット: authKey = %q, want %q", fromSecret.AuthKey, want)
	}

	fromAuthKey := tailscaleDocumentOf(t, tailscaleProfile(), tailscaleSecrets(tailscaleAuthKey))
	if fromAuthKey.AuthKey != tailscaleAuthKey {
		t.Errorf("認証キー: authKey = %q, want %q", fromAuthKey.AuthKey, tailscaleAuthKey)
	}
}

func TestTheTailscaleDocumentCarriesTheSettings(t *testing.T) {
	profile := tailscaleProfile()
	profile.Tailscale = &TailscaleSettings{
		Tags: []string{"tag:sshc", "tag:ops"}, AcceptRoutes: true, LoginServer: "https://headscale.example.jp:8443",
	}

	document := tailscaleDocumentOf(t, profile, tailscaleSecrets(tailscaleAuthKey))

	want := tailscaleDocument{
		AuthKey: tailscaleAuthKey, AdvertiseTags: "tag:sshc,tag:ops", Hostname: "sshc-office", AcceptRoutes: true,
		LoginServer: "https://headscale.example.jp:8443", LoginServerName: "headscale.example.jp",
	}
	if document != want {
		t.Fatalf("document = %+v, want %+v", document, want)
	}
}

// アドレスで書いたコントロールサーバーと、Tailscale のコントロールサーバーには、agent が
// 名前解決して控える名前が無い。
func TestOnlyANamedLoginServerIsPinned(t *testing.T) {
	for loginServer, want := range map[string]string{
		"":                             "",
		"http://192.0.2.10:8080":       "",
		"https://headscale.example.jp": "headscale.example.jp",
	} {
		if name := tailscaleLoginServerName(loginServer); name != want {
			t.Errorf("tailscaleLoginServerName(%q) = %q, want %q", loginServer, name, want)
		}
	}
}

// プロファイル名には空白や日本語も使える。tailnet の一覧に出る名前は DNS のラベルにする。
func TestTheTailnetHostnameIsADNSLabelMadeFromTheProfileName(t *testing.T) {
	for profileName, want := range map[string]string{
		"office":                 "sshc-office",
		"Office VPN (Tokyo)":     "sshc-office-vpn-tokyo",
		"研究室":                    "sshc",
		"研究室 lab":                "sshc-lab",
		strings.Repeat("a", 100): "sshc-" + strings.Repeat("a", maxHostLabelLength-len("sshc-")),
	} {
		if hostname := tailscaleHostname(profileName); hostname != want {
			t.Errorf("tailscaleHostname(%q) = %q, want %q", profileName, hostname, want)
		}
	}
}

// キーは、表示するログから伏せる。
func TestTheTailscaleKeyIsRedactedFromTheLogs(t *testing.T) {
	logs := redactLogs("invalid key: "+tailscaleAuthKey, tailscaleSecrets(tailscaleAuthKey))
	if strings.Contains(logs, tailscaleAuthKey) {
		t.Fatalf("ログにキーが現れた: %s", logs)
	}
}
