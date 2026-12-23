package sshclient_test

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"sshc/internal/effective"
	"sshc/internal/sshclient"
)

// testFacts は、トークンと ~ の展開に使うこのマシンの事実である。
var testFacts = effective.LocalFacts{User: "tester", Home: testHome, Hostname: "laptop.local", UID: "501"}

// valuesFor は、解決器の結果を手で組み立てる。
//
// 設定を読むのはこのパッケージの仕事ではないので、フィクスチャも設定ではなく
// 「解決の結果」である。
func valuesFor(entries map[string][]string) effective.Values {
	values := effective.Values{Entries: map[string][]string{}}
	for keyword, list := range entries {
		values.Keywords = append(values.Keywords, keyword)
		values.Entries[keyword] = list
	}
	return values
}

func TestAuthenticationBindingCoversDestinationAndJumpRoute(t *testing.T) {
	base := sshclient.Target{
		Alias: "edge", HostName: "edge.example", Port: "22", User: "deploy",
		Strict: "yes", Methods: sshclient.DefaultMethods(),
		Jump: []sshclient.Target{{
			Alias: "bastion", HostName: "jump.example", Port: "2222", User: "ops",
			Strict: "yes", Methods: sshclient.DefaultMethods(),
		}},
	}
	original := base.AuthenticationBinding()
	if len(original) != 64 {
		t.Fatalf("binding length = %d, want a SHA-256 hex digest", len(original))
	}

	tests := map[string]func(*sshclient.Target){
		"hostname":      func(target *sshclient.Target) { target.HostName = "other.example" },
		"port":          func(target *sshclient.Target) { target.Port = "2200" },
		"user":          func(target *sshclient.Target) { target.User = "root" },
		"proxy command": func(target *sshclient.Target) { target.ProxyCommand = "nc proxy 22" },
		"jump host":     func(target *sshclient.Target) { target.Jump[0].HostName = "other-jump.example" },
		"jump user":     func(target *sshclient.Target) { target.Jump[0].User = "root" },
	}
	for name, mutate := range tests {
		t.Run(name, func(t *testing.T) {
			changed := base
			changed.Jump = append([]sshclient.Target{}, base.Jump...)
			mutate(&changed)
			if got := changed.AuthenticationBinding(); got == original {
				t.Fatalf("binding did not change: %s", got)
			}
		})
	}

	renamed := base
	renamed.Alias = "renamed-edge"
	if got := renamed.AuthenticationBinding(); got != original {
		t.Fatalf("alias-only rename changed destination binding: %s != %s", got, original)
	}
}

// 同じ HostName でも、VPN プロファイルが違えば別のネットワークの相手でありうる。
// プロファイルを付けたとき、付け替えたとき、外したときに、保存済みのパスワード・
// TOTP・起動スニペットをそのまま送らないよう、結び付けの値が変わる。付けた
// プロファイルが見つからない接続も、VPN を付けていない接続とは別の値になる。
func TestAuthenticationBindingChangesWhenTheVPNProfileChanges(t *testing.T) {
	direct := sshclient.Target{
		Alias: "lab", HostName: "10.9.9.1", Port: "22", User: "deploy",
		Strict: "yes", Methods: sshclient.DefaultMethods(),
	}
	throughLab := direct
	throughLab.VPN, throughLab.VPNProfileID = "lab", "0123456789abcdef0123456789abcdef"
	throughOffice := direct
	throughOffice.VPN, throughOffice.VPNProfileID = "office", "fedcba9876543210fedcba9876543210"
	throughMissing := direct
	throughMissing.VPN = "missing"

	bindings := map[string]string{
		"no VPN":                direct.AuthenticationBinding(),
		"through lab":           throughLab.AuthenticationBinding(),
		"through office":        throughOffice.AuthenticationBinding(),
		"through a missing lab": throughMissing.AuthenticationBinding(),
	}
	seen := map[string]string{}
	for route, binding := range bindings {
		if other, duplicate := seen[binding]; duplicate {
			t.Fatalf("%s and %s share the binding %s", route, other, binding)
		}
		seen[binding] = route
	}
}

// 結び付けの値は、VPN プロファイルを名前ではなく識別子で持つ。プロファイルの名前を
// 変えても、同じプロファイルを通る接続の値は変わらない。削除して同じ名前で作り直した
// プロファイルは識別子が違うので、別の値になる。
func TestAuthenticationBindingFollowsTheVPNProfileIDRatherThanItsName(t *testing.T) {
	throughLab := sshclient.Target{
		Alias: "web", HostName: "10.9.9.1", Port: "22", User: "deploy",
		Strict: "yes", Methods: sshclient.DefaultMethods(),
		VPN: "lab", VPNProfileID: "0123456789abcdef0123456789abcdef",
	}
	renamed := throughLab
	renamed.VPN = "lab 2"
	recreated := throughLab
	recreated.VPNProfileID = "fedcba9876543210fedcba9876543210"

	if renamed.AuthenticationBinding() != throughLab.AuthenticationBinding() {
		t.Fatal("renaming the VPN profile changed the binding")
	}
	if recreated.AuthenticationBinding() == throughLab.AuthenticationBinding() {
		t.Fatal("a profile recreated under the same name shares the binding of the removed one")
	}
}

// VPN を付けていない接続の結び付けは、VPN を結び付けに入れる前と同じ値になる。
// 変わると、VPN と関係の無い接続の保存済みの割り当てまで、すべて停止中になる。
func TestAuthenticationBindingWithoutAVPNKeepsTheValueSavedAssignmentsHold(t *testing.T) {
	target := sshclient.Target{
		Alias: "edge", HostName: "edge.example", Port: "22", User: "deploy",
		Strict: "yes", Methods: sshclient.DefaultMethods(),
		Jump: []sshclient.Target{{
			Alias: "bastion", HostName: "jump.example", Port: "2222", User: "ops",
			Strict: "yes", Methods: sshclient.DefaultMethods(),
		}},
	}
	// VPN を結び付けに入れる前の AuthenticationBinding が返した値である。
	const savedBeforeVPN = "a11781082024c713e84da7b5c6e5817a6f0fed554bd1cc0b5a2151a91fe0019b"
	if got := target.AuthenticationBinding(); got != savedBeforeVPN {
		t.Fatalf("binding = %s, want %s", got, savedBeforeVPN)
	}
}

func resolverFor(table map[string]map[string][]string) sshclient.Resolver {
	return func(alias string) (effective.Values, error) {
		entries, known := table[alias]
		if !known {
			return effective.Values{}, errors.New("no such alias: " + alias)
		}
		return valuesFor(entries), nil
	}
}

func TestNewTargetTakesTheValuesTheResolverDecided(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"bastion": {
			"hostname": {"203.0.113.10"},
			"port":     {"2222"},
			"user":     {"ops"},
			// 設定に書かれる表記はスラッシュ区切りである。解くのはこの下。
			"identityfile": {"~/.ssh/first", testOutsideKey},
			// 解決器は代入ひとつずつを返す。値の中の空白は代入の区切りではない。
			"setenv": {"ONE=1", "GREETING=hello world"},
		},
	})

	target, err := sshclient.NewTarget("bastion", resolve, testFacts)
	notices := target.Notices
	if err != nil {
		t.Fatal(err)
	}
	if len(notices) != 0 {
		t.Errorf("notices = %#v", notices)
	}
	if target.Address() != "203.0.113.10:2222" || target.User != "ops" {
		t.Errorf("target = %+v", target)
	}
	// ~ はここで解く。ssh -G は ~ を残すので、解決器の結果には残っている。
	// ホームの外にある二つ目は、継ぎ足されず絶対のまま残らなければならない。
	want := []string{filepath.Join(testHome, ".ssh", "first"), testOutsideKey}
	if len(target.Identities) != 2 || target.Identities[0] != want[0] || target.Identities[1] != want[1] {
		t.Errorf("identities = %#v, want %#v", target.Identities, want)
	}
	if len(target.SetEnv) != 2 || target.SetEnv[0] != (sshclient.EnvVar{Name: "ONE", Value: "1"}) ||
		target.SetEnv[1] != (sshclient.EnvVar{Name: "GREETING", Value: "hello world"}) {
		t.Errorf("setenv = %#v", target.SetEnv)
	}
}

// 何も書かれていない設定でも接続はできる。既定を持つのは解決器なので、
// ここに来る時点で hostname も port も user も決まっている。
func TestNewTargetRefusesWhenNoHostNameWasDecided(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{"bare": {}})
	if _, err := sshclient.NewTarget("bare", resolve, testFacts); !errors.Is(err, sshclient.ErrNoHostName) {
		t.Fatalf("NewTarget = %v, want ErrNoHostName", err)
	}
}

// ProxyCommand は接続の一部として運ぶ。かつてここは断っていた。
//
// トークンはこの時点で展開する。解決器は生のまま返す。`ssh -G` がそうする
// からで、OpenSSH が展開するのは接続する瞬間である。展開しないと、`%h` を
// 持ったままの表記がそのままプログラムの引数になる。
func TestNewTargetCarriesProxyCommandWithItsTokensExpanded(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"jump": {
			"hostname":     {"198.51.100.9"},
			"port":         {"2222"},
			"user":         {"ops"},
			"proxycommand": {"/usr/bin/nc %h %p"},
		},
	})
	target, err := sshclient.NewTarget("jump", resolve, testFacts)
	if err != nil {
		t.Fatalf("NewTarget = %v", err)
	}
	if target.ProxyCommand != "/usr/bin/nc 198.51.100.9 2222" {
		t.Errorf("ProxyCommand = %q", target.ProxyCommand)
	}
}

// ProxyJump none は「使わない」なので、衝突ではない。
func TestNewTargetAcceptsProxyCommandWhenProxyJumpIsOff(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"one": {
			"hostname":     {"198.51.100.9"},
			"proxycommand": {"/usr/bin/nc %h %p"},
			"proxyjump":    {"none"},
		},
	})
	target, err := sshclient.NewTarget("one", resolve, testFacts)
	if err != nil {
		t.Fatalf("NewTarget = %v", err)
	}
	if target.ProxyCommand == "" {
		t.Error("ProxyCommand was dropped")
	}
}

// ProxyCommand none は「使わない」という指定なので、断る理由にならない。
func TestNewTargetAcceptsProxyCommandTurnedOff(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"direct": {"hostname": {"198.51.100.9"}, "proxycommand": {"none"}},
	})
	target, err := sshclient.NewTarget("direct", resolve, testFacts)
	if err != nil {
		t.Fatalf("NewTarget = %v", err)
	}
	if target.ProxyCommand != "" {
		t.Errorf("ProxyCommand = %q, want none", target.ProxyCommand)
	}
}

func TestNewTargetExpandsTheProxyJumpChainInOrder(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"inner": {"hostname": {"10.0.0.5"}, "user": {"deep"}, "proxyjump": {"edge"}},
		"edge":  {"hostname": {"198.51.100.1"}, "user": {"gate"}, "port": {"2200"}},
		"final": {"hostname": {"10.0.0.9"}, "proxyjump": {"inner"}},
	})

	target, err := sshclient.NewTarget("final", resolve, testFacts)
	if err != nil {
		t.Fatal(err)
	}
	if len(target.Jump) != 1 || target.Jump[0].Alias != "inner" {
		t.Fatalf("jump = %#v", target.Jump)
	}
	inner := target.Jump[0]
	if len(inner.Jump) != 1 || inner.Jump[0].Address() != "198.51.100.1:2200" {
		t.Fatalf("nested jump = %#v", inner.Jump)
	}
}

// ssh は、2 つ目からの踏み台へ `ssh -J <手前の踏み台>` で接続する。コマンドラインの -J が、その踏み台自身の
// ProxyJump と ProxyCommand に勝つ。
func TestAHopReachedThroughAnotherIgnoresItsOwnRoute(t *testing.T) {
	for name, own := range map[string]map[string][]string{
		"ProxyJump":    {"hostname": {"192.0.2.5"}, "proxyjump": {"gw"}},
		"ProxyCommand": {"hostname": {"192.0.2.5"}, "proxycommand": {"nc relay 22"}},
	} {
		t.Run(name, func(t *testing.T) {
			resolve := resolverFor(map[string]map[string][]string{
				"final": {"hostname": {"192.0.2.9"}, "proxyjump": {"gw,inner"}},
				"gw":    {"hostname": {"198.51.100.1"}},
				"inner": own,
			})
			target, err := sshclient.NewTarget("final", resolve, testFacts)
			if err != nil {
				t.Fatal(err)
			}
			var route []string
			for _, hop := range target.JumpRoute() {
				route = append(route, hop.Alias)
			}
			if !slices.Equal(route, []string{"gw", "inner"}) || target.Jump[1].ProxyCommand != "" {
				t.Errorf("route = %v with ProxyCommand %q, want gw then inner without one", route, target.Jump[1].ProxyCommand)
			}
		})
	}
}

// 1 つ目の踏み台へはこのマシンから直接つなぐので、自身のルートを使う。
func TestTheFirstHopKeepsItsOwnRoute(t *testing.T) {
	target, err := sshclient.NewTarget("final", resolverFor(map[string]map[string][]string{
		"final": {"hostname": {"192.0.2.9"}, "proxyjump": {"gw,inner"}},
		"gw":    {"hostname": {"198.51.100.1"}, "proxycommand": {"nc relay 22"}},
		"inner": {"hostname": {"192.0.2.5"}},
	}), testFacts)
	if err != nil {
		t.Fatal(err)
	}
	if target.Jump[0].ProxyCommand != "nc relay 22" {
		t.Errorf("ProxyCommand = %q, want the first hop's own", target.Jump[0].ProxyCommand)
	}
}

// %j は、ssh がその踏み台へ接続するときの ProxyJump、つまり 1 つ手前の踏み台である。
func TestTheJumpTokenOfAHopIsTheHopBeforeIt(t *testing.T) {
	target, err := sshclient.NewTarget("final", resolverFor(map[string]map[string][]string{
		"final": {"hostname": {"192.0.2.9"}, "proxyjump": {"gw,inner"}},
		"gw":    {"hostname": {"198.51.100.1"}},
		"inner": {"hostname": {"192.0.2.5"}, "identityfile": {"~/.ssh/through-%j"}},
	}), testFacts)
	if err != nil {
		t.Fatal(err)
	}
	if got := target.Jump[1].Identities; !slices.Equal(got, []string{filepath.Join(testHome, ".ssh", "through-gw")}) {
		t.Errorf("identities = %v, want the hop before it in the token", got)
	}
}

func TestAPercentEncodedUserInAnSSHURIIsReadAsTheUser(t *testing.T) {
	target, err := sshclient.NewTarget("final", resolverFor(map[string]map[string][]string{
		"final": {"hostname": {"192.0.2.9"}, "proxyjump": {"ssh://bob%40corp@gw:2222"}},
		"gw":    {"hostname": {"198.51.100.1"}},
	}), testFacts)
	if err != nil {
		t.Fatal(err)
	}
	if hop := target.Jump[0]; hop.User != "bob@corp" || hop.Address() != "198.51.100.1:2222" {
		t.Errorf("hop = %s at %s, want bob@corp at the gateway", hop.User, hop.Address())
	}
}

// リストに書かれた user と port は、そのホップ自身の設定に勝つ。
func TestAJumpListOverridesTheHopOwnUserAndPort(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"target": {"hostname": {"10.0.0.9"}, "proxyjump": {"someone@edge:2022"}},
		"edge":   {"hostname": {"198.51.100.1"}, "user": {"gate"}, "port": {"2200"}},
	})

	target, err := sshclient.NewTarget("target", resolve, testFacts)
	if err != nil {
		t.Fatal(err)
	}
	hop := target.Jump[0]
	if hop.User != "someone" || hop.Port != "2022" {
		t.Errorf("hop = %+v, want the list's user and port", hop)
	}
}

// リスト側の上書きは ProxyCommand のトークンを展開する前に確定しなければならない。
// Target だけを後から書き換えると、ホスト鍵と認証は 2022 を対象にする一方で、実際の
// transport は ProxyCommand に残った 2200 を開く。
func TestAJumpListOverrideAlsoReachesTheHopProxyCommandTokens(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"target": {"hostname": {"10.0.0.9"}, "proxyjump": {"someone@edge:2022"}},
		"edge": {
			"hostname":     {"198.51.100.1"},
			"user":         {"gate"},
			"port":         {"2200"},
			"proxycommand": {"/usr/bin/nc %h %p --user %r"},
		},
	})

	target, err := sshclient.NewTarget("target", resolve, testFacts)
	if err != nil {
		t.Fatal(err)
	}
	hop := target.Jump[0]
	if hop.User != "someone" || hop.Port != "2022" {
		t.Fatalf("hop = %+v, want the list's user and port", hop)
	}
	if hop.ProxyCommand != "/usr/bin/nc 198.51.100.1 2022 --user someone" {
		t.Errorf("ProxyCommand = %q, want the overridden hop identity", hop.ProxyCommand)
	}
}

// ProxyJump のトークンは、接続する側が展開する。
//
// `ssh -G` は生のまま報告する。OpenSSH がこれを展開するのは接続する瞬間だから
// であり、解決器もそれに倣っている。だから展開はここでしか起きない。展開しないと
// `%r@gateway` は「%r という名前のユーザー」への認証になり、publickey は通らず、
// 残る方式も無いままハンドシェイクが終わる。実際そうなっていた。
//
// %r が指すのは最終的な行き先のユーザーであって、手前のホップのそれではない。
func TestProxyJumpTokensAreExpandedAgainstTheFinalDestination(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"far": {
			"hostname":  {"qes02"},
			"user":      {"someone"},
			"port":      {"2022"},
			"proxyjump": {"%r@gateway.example"},
		},
		"gateway.example": {"hostname": {"gateway.example"}, "user": {"nobody"}},
	})

	target, err := sshclient.NewTarget("far", resolve, testFacts)
	if err != nil {
		t.Fatal(err)
	}
	if len(target.Jump) != 1 {
		t.Fatalf("jump = %#v", target.Jump)
	}
	if target.Jump[0].User != "someone" {
		t.Errorf("hop user = %q, want the final destination's user", target.Jump[0].User)
	}
}

// ProxyJump が受け取るのは %%、%h、%n、%p、%r の 5 つだけである。
//
// 展開できないものを暗黙に残さない。その文字列はユーザー名やホスト名として
// そのまま使われる。
func TestProxyJumpRefusesATokenOpenSSHDoesNotAllowThere(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"far": {"hostname": {"10.0.0.9"}, "proxyjump": {"%u@gateway.example"}},
	})
	if _, err := sshclient.NewTarget("far", resolve, testFacts); err == nil {
		t.Fatal("NewTarget accepted a token ProxyJump does not take")
	}
}

func TestAProxyJumpCycleStopsAtTheDepthLimit(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"a": {"hostname": {"10.0.0.1"}, "proxyjump": {"b"}},
		"b": {"hostname": {"10.0.0.2"}, "proxyjump": {"a"}},
	})
	if _, err := sshclient.NewTarget("a", resolve, testFacts); !errors.Is(err, sshclient.ErrJumpDepth) {
		t.Fatalf("NewTarget = %v, want ErrJumpDepth", err)
	}
}

// ProxyJump none は連鎖を持たないという指定である。
func TestProxyJumpNoneLeavesNoChain(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"plain": {"hostname": {"10.0.0.9"}, "proxyjump": {"none"}},
	})
	target, err := sshclient.NewTarget("plain", resolve, testFacts)
	if err != nil {
		t.Fatal(err)
	}
	if len(target.Jump) != 0 {
		t.Errorf("jump = %#v", target.Jump)
	}
}

// 接続はするが honour しないものは notice になる。転送が無いことを理由に
// 接続そのものを断ると、転送を使っていない日にも接続できなくなる。
func TestUnhonouredKeywordsBecomeNoticesRatherThanRefusals(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"work": {
			"hostname":      {"10.0.0.9"},
			"controlmaster": {"auto"},
			"forwardx11":    {"no"},
		},
	})

	target, err := sshclient.NewTarget("work", resolve, testFacts)
	notices := target.Notices
	if err != nil {
		t.Fatal(err)
	}
	if target.HostName != "10.0.0.9" {
		t.Errorf("the connection was not built: %+v", target)
	}
	found := map[string]bool{}
	for _, notice := range notices {
		found[notice.Keyword] = true
	}
	if !found["controlmaster"] {
		t.Errorf("notices = %#v", notices)
	}
	// no は機能を無効にする指定なので通知しない。
	if found["forwardx11"] {
		t.Error("ForwardX11 no produced a notice about a feature the user turned off")
	}
}

func TestMethodOrderFollowsPreferredAuthentications(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"host": {
			"hostname":                     {"10.0.0.9"},
			"preferredauthentications":     {"password,publickey"},
			"kbdinteractiveauthentication": {"no"},
		},
	})
	target, err := sshclient.NewTarget("host", resolve, testFacts)
	if err != nil {
		t.Fatal(err)
	}
	order := target.Methods.Order()
	if len(order) != 2 || order[0] != "password" || order[1] != "publickey" {
		t.Errorf("order = %#v", order)
	}
}

// PubkeyAuthentication は yes と no の他に、鍵をサーバーに結び付けるかの語も受け付ける。どちらも鍵を使う指定である。
func TestPubkeyAuthenticationReadsTheHostBindingWordsLikeOpenSSH(t *testing.T) {
	for value, offered := range map[string]bool{
		"yes": true, "true": true, "unbound": true, "host-bound": true, "Unbound": true, "no": false, "false": false,
	} {
		resolve := resolverFor(map[string]map[string][]string{
			"dunlin": {"hostname": {"192.0.2.9"}, "pubkeyauthentication": {value}},
		})
		target, err := sshclient.NewTarget("dunlin", resolve, testFacts)
		if err != nil {
			t.Fatal(err)
		}
		if got := slices.Contains(target.Methods.Order(), "publickey"); got != offered {
			t.Errorf("PubkeyAuthentication %s: publickey offered = %t, want %t", value, got, offered)
		}
	}
}

// 何も書かれていなければ OpenSSH の既定順である。gssapi と hostbased は
// このクライアントに無いので現れない。
func TestTheDefaultMethodOrderIsOpenSSHs(t *testing.T) {
	order := sshclient.DefaultMethods().Order()
	want := []string{"publickey", "keyboard-interactive", "password"}
	if len(order) != len(want) {
		t.Fatalf("order = %#v, want %#v", order, want)
	}
	for index := range want {
		if order[index] != want[index] {
			t.Fatalf("order = %#v, want %#v", order, want)
		}
	}
}

func TestNumericValuesBecomeDurations(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"host": {
			"hostname":            {"10.0.0.9"},
			"serveraliveinterval": {"30"},
			"serveralivecountmax": {"2"},
			"connecttimeout":      {"nonsense"},
		},
	})
	target, err := sshclient.NewTarget("host", resolve, testFacts)
	if err != nil {
		t.Fatal(err)
	}
	if target.KeepAlive != 30*time.Second || target.KeepAliveMax != 2 {
		t.Errorf("keepalive = %v/%d", target.KeepAlive, target.KeepAliveMax)
	}
	// 読めない値は既定へ戻す。設定の数字ひとつで接続できなくなる理由はない。
	if target.Timeout != 0 {
		t.Errorf("timeout = %v", target.Timeout)
	}
}

// B4 で落とすと決めたキーワードは、notice を出し続ける。暗黙に無視すると、
// 書いた設定が効いていないことに気づけない。
func TestDroppedKeywordsLeaveANotice(t *testing.T) {
	entries := map[string][]string{"hostname": {"10.0.0.9"}}
	dropped := []string{
		"remoteforward", "forwardx11", "controlmaster", "controlpath",
		"localcommand", "certificatefile", "sendenv",
	}
	for _, keyword := range dropped {
		entries[keyword] = []string{"something the user wrote"}
	}
	resolve := resolverFor(map[string]map[string][]string{"work": entries})

	target, err := sshclient.NewTarget("work", resolve, testFacts)
	notices := target.Notices
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, notice := range notices {
		seen[notice.Keyword] = true
	}
	for _, keyword := range dropped {
		if !seen[keyword] {
			t.Errorf("%s was dropped silently", keyword)
		}
	}
}

// 転送は Target に載り、notice にはならない。実装されたからである。
func TestForwardsAreCarriedRatherThanNoticed(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"work": {
			"hostname":       {"10.0.0.9"},
			"localforward":   {"8080 10.0.0.5:80"},
			"dynamicforward": {"1080"},
			"remoteforward":  {"9080 127.0.0.1:80"},
			"forwardagent":   {"yes"},
		},
	})
	target, err := sshclient.NewTarget("work", resolve, testFacts)
	notices := target.Notices
	if err != nil {
		t.Fatal(err)
	}
	if len(notices) != 0 {
		t.Fatalf("an implemented feature still produced notices: %#v", notices)
	}
	if !target.AgentForward {
		t.Error("ForwardAgent yes did not reach the target")
	}
	if len(target.Forwards) != 3 {
		t.Fatalf("forwards = %#v", target.Forwards)
	}
	// 並びは固定である。接続のたびに一覧が並び替わってはならない。
	if target.Forwards[0].Kind != "dynamic" || target.Forwards[1].Kind != "local" || target.Forwards[2].Kind != "remote" {
		t.Fatalf("forwards = %#v, want a stable order", target.Forwards)
	}
	if target.Forwards[1].To != "10.0.0.5:80" || target.Forwards[1].ListenPort != "8080" {
		t.Errorf("forward = %#v", target.Forwards[1])
	}
	if target.Forwards[2].To != "127.0.0.1:80" || target.Forwards[2].ListenPort != "9080" {
		t.Errorf("remote forward = %#v", target.Forwards[2])
	}
}

// bind するのはループバックだけである。それ以外が書かれていたら束ねて
// notice を出す。転送の設定ひとつで接続できなくなる方が困る。
func TestANonLoopbackBindIsFoldedOntoLoopback(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"work": {"hostname": {"10.0.0.9"}, "localforward": {"0.0.0.0:8080 10.0.0.5:80"}},
	})
	target, err := sshclient.NewTarget("work", resolve, testFacts)
	notices := target.Notices
	if err != nil {
		t.Fatal(err)
	}
	if len(target.Forwards) != 1 || target.Forwards[0].Address() != "127.0.0.1:8080" {
		t.Fatalf("forwards = %#v", target.Forwards)
	}
	if len(notices) != 1 || !strings.Contains(notices[0].Detail, "127.0.0.1") {
		t.Fatalf("notices = %#v, want the fold to be said out loud", notices)
	}
}

// 読めない値は notice を出して飛ばす。書式ひとつで接続できなくなる理由が無い。
func TestAnUnreadableForwardIsSkippedRatherThanFatal(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"work": {
			"hostname":     {"10.0.0.9"},
			"localforward": {"nonsense", "8080 10.0.0.5:80"},
		},
	})
	target, err := sshclient.NewTarget("work", resolve, testFacts)
	notices := target.Notices
	if err != nil {
		t.Fatalf("an unreadable forward refused the connection: %v", err)
	}
	if len(target.Forwards) != 1 {
		t.Fatalf("forwards = %#v, want the readable one", target.Forwards)
	}
	if len(notices) != 1 {
		t.Fatalf("notices = %#v", notices)
	}
}

// HostKeyAlgorithms は、交渉で名乗る順をユーザーが決める指定である。
//
// 書かれていればそれが順序である。OpenSSH はこの指定があるとき
// known_hosts による並べ替えを行わない。先頭の一文字（+ - ^）も OpenSSH が
// 決めている形であり、それぞれ既定へ足す・既定から外す・既定の先頭へ移す。
// 書かれていなければ空である。ここが埋まっていると known_hosts が黙らされる。
// `ssh -G` は指定が無くても既定の一覧を出力するが、この解決器が既定を入れるのは
// hostname と user と port の三つだけであり、それに頼っている。
func TestHostKeyAlgorithmsStaysEmptyWhenNothingWasWritten(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{"host": {"hostname": {"10.0.0.9"}}})
	target, err := sshclient.NewTarget("host", resolve, testFacts)
	if err != nil {
		t.Fatal(err)
	}
	if len(target.HostKeyAlgorithms) != 0 {
		t.Errorf("algorithms = %#v, want known_hosts to decide", target.HostKeyAlgorithms)
	}
}

func TestHostKeyAlgorithmsFollowsWhatWasWritten(t *testing.T) {
	algorithmsFor := func(t *testing.T, written string) []string {
		t.Helper()
		resolve := resolverFor(map[string]map[string][]string{
			"host": {"hostname": {"10.0.0.9"}, "hostkeyalgorithms": {written}},
		})
		target, err := sshclient.NewTarget("host", resolve, testFacts)
		if err != nil {
			t.Fatal(err)
		}
		return target.HostKeyAlgorithms
	}

	// 素の並びは既定を置き換える。
	if got := algorithmsFor(t, "ssh-ed25519,rsa-sha2-512"); len(got) != 2 ||
		got[0] != "ssh-ed25519" || got[1] != "rsa-sha2-512" {
		t.Errorf("plain list = %#v", got)
	}

	// + は既定の後ろへ足す。
	appended := algorithmsFor(t, "+ssh-dss")
	if len(appended) < 2 || appended[len(appended)-1] != "ssh-dss" {
		t.Errorf("+ssh-dss = %#v", appended)
	}
	if appended[0] != "ssh-ed25519" {
		t.Errorf("+ssh-dss changed the head of the default: %#v", appended)
	}

	// - は既定から外す。外す側だけがパターンを受け取る。
	kept := algorithmsFor(t, "-ecdsa-sha2-*")
	if len(kept) == 0 {
		t.Fatal("-ecdsa-sha2-* removed everything")
	}
	for _, algorithm := range kept {
		if strings.HasPrefix(algorithm, "ecdsa") {
			t.Errorf("-ecdsa-sha2-* left %q behind: %#v", algorithm, kept)
		}
	}

	// ^ は既定の先頭へ移す。二度は現れない。
	moved := algorithmsFor(t, "^rsa-sha2-256")
	if len(moved) == 0 || moved[0] != "rsa-sha2-256" {
		t.Fatalf("^rsa-sha2-256 = %#v", moved)
	}
	seen := 0
	for _, algorithm := range moved {
		if algorithm == "rsa-sha2-256" {
			seen++
		}
	}
	if seen != 1 {
		t.Errorf("^rsa-sha2-256 appears %d times: %#v", seen, moved)
	}
}

// IdentityFile のトークンは、ProxyJump の上書きのあとの、この行き先の値で展開する。
// ホストごとに鍵を分ける `~/.ssh/%r@%h` がそのまま接続で使える。
func TestNewTargetExpandsIdentityFileTokensForThisDestination(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"web": {
			"hostname": {"web.example"}, "port": {"22"}, "user": {"deploy"},
			"proxyjump":    {"ops@bastion:2222"},
			"identityfile": {"~/.ssh/%r@%h", "%d/.ssh/id_%n", "~/.ssh/100%%"},
		},
		"bastion": {
			"hostname": {"jump.example"}, "port": {"22"}, "user": {"nobody"},
			"identityfile": {"~/.ssh/%r-%p"},
		},
	})

	target, err := sshclient.NewTarget("web", resolve, testFacts)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		filepath.Join(testHome, ".ssh", "deploy@web.example"),
		filepath.Join(testHome, ".ssh", "id_web"),
		filepath.Join(testHome, ".ssh", "100%"),
	}
	if strings.Join(target.Identities, "\n") != strings.Join(want, "\n") {
		t.Errorf("identities = %#v, want %#v", target.Identities, want)
	}
	// 踏み台の %r と %p は、ProxyJump に書かれた ops と 2222 である。
	hop := filepath.Join(testHome, ".ssh", "ops-2222")
	if len(target.Jump) != 1 || len(target.Jump[0].Identities) != 1 || target.Jump[0].Identities[0] != hop {
		t.Errorf("jump identities = %#v, want %q", target.Jump, hop)
	}
}

// 展開できない値の鍵は、文字どおりのファイル名として探しにいかず、理由を notice にする。
func TestNewTargetSkipsIdentityFilesItCannotExpandAndSaysWhy(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"web": {
			"hostname": {"web.example"}, "port": {"22"}, "user": {"deploy"},
			"identityfile": {"~/.ssh/%T", "keys/relative", "${KEYS}/web", "~other/.ssh/id", "~/.ssh/kept"},
		},
	})

	target, err := sshclient.NewTarget("web", resolve, testFacts)
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(testHome, ".ssh", "kept"); len(target.Identities) != 1 || target.Identities[0] != want {
		t.Errorf("identities = %#v, want only %q", target.Identities, want)
	}
	skipped := 0
	for _, notice := range target.Notices {
		if notice.Keyword == "identityfile" {
			skipped++
		}
	}
	if skipped != 4 {
		t.Errorf("notices = %#v, want one per skipped key", target.Notices)
	}
}

// StrictHostKeyChecking の true は yes、false と off は no である（OpenSSH の
// multistate_strict_hostkey）。true を尋ねる扱いにすると、未知のホストを断る
// 設定が確認だけで通る。
func TestNewTargetReadsStrictHostKeyCheckingLikeOpenSSH(t *testing.T) {
	for written, want := range map[string]string{
		"yes": "yes", "true": "yes", "True": "yes",
		"no": "no", "false": "no", "off": "no",
		"accept-new": "accept-new", "ask": "ask", "": "",
	} {
		resolve := resolverFor(map[string]map[string][]string{
			"web": {"hostname": {"web.example"}, "port": {"22"}, "user": {"deploy"}, "stricthostkeychecking": {written}},
		})
		target, err := sshclient.NewTarget("web", resolve, testFacts)
		if err != nil {
			t.Fatal(err)
		}
		if target.Strict != want {
			t.Errorf("StrictHostKeyChecking %q = %q, want %q", written, target.Strict, want)
		}
	}
}

// UserKnownHostsFile と GlobalKnownHostsFile は、書かれていなければ OpenSSH の既定の
// ファイルを使う。書かれていれば OpenSSH と同じく、User は ~・${NAME}・トークンを、
// Global は ~ だけを展開し、none ならファイルを使わない。
func TestNewTargetReadsTheKnownHostsFilesLikeOpenSSH(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"plain": {"hostname": {"plain.example"}, "port": {"22"}, "user": {"deploy"}},
		"work": {
			"hostname": {"Work.Example"}, "port": {"22"}, "user": {"deploy"},
			"userknownhostsfile":   {"~/.ssh/known_hosts.d/%k", "${SSHC_SHARED}/%h"},
			"globalknownhostsfile": {"~/global/%h"},
			"hostkeyalias":         {"WorkAlias"},
		},
		"disposable": {
			"hostname": {"disposable.example"}, "port": {"22"}, "user": {"deploy"},
			"userknownhostsfile": {"/dev/null"}, "globalknownhostsfile": {"none"}, "stricthostkeychecking": {"no"},
		},
	})
	facts := testFacts
	facts.LookupEnv = func(name string) (string, bool) {
		if name == "SSHC_SHARED" {
			return testHome + "/shared", true
		}
		return "", false
	}
	facts.GlobalKnownHostsFiles = []string{"/etc/ssh/ssh_known_hosts"}

	plain, err := sshclient.NewTarget("plain", resolve, facts)
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join(testHome, ".ssh", "known_hosts"); len(plain.KnownHosts.User) != 2 || plain.KnownHosts.User[0] != want {
		t.Errorf("default user files = %#v, want %q first", plain.KnownHosts.User, want)
	}
	if strings.Join(plain.KnownHosts.Global, "\n") != strings.Join(facts.GlobalKnownHostsFiles, "\n") {
		t.Errorf("default global files = %#v, want this machine's %#v", plain.KnownHosts.Global, facts.GlobalKnownHostsFiles)
	}

	work, err := sshclient.NewTarget("work", resolve, facts)
	if err != nil {
		t.Fatal(err)
	}
	// OpenSSH は HostKeyAlias を小文字にし、%k はその値になる。
	wantUser := []string{
		filepath.Join(testHome, ".ssh", "known_hosts.d", "workalias"),
		filepath.Join(testHome, "shared", "Work.Example"),
	}
	wantGlobal := []string{filepath.Join(testHome, "global", "%h")}
	if strings.Join(work.KnownHosts.User, "\n") != strings.Join(wantUser, "\n") ||
		strings.Join(work.KnownHosts.Global, "\n") != strings.Join(wantGlobal, "\n") {
		t.Errorf("known hosts = %#v, want user %#v and global %#v", work.KnownHosts, wantUser, wantGlobal)
	}
	if work.HostKeyAlias != "workalias" {
		t.Errorf("HostKeyAlias = %q", work.HostKeyAlias)
	}

	// /dev/null はどの OS でもこの OS の null デバイスを指す。
	disposable, err := sshclient.NewTarget("disposable", resolve, facts)
	if err != nil {
		t.Fatal(err)
	}
	if len(disposable.KnownHosts.User) != 1 || disposable.KnownHosts.User[0] != os.DevNull || len(disposable.KnownHosts.Global) != 0 {
		t.Errorf("known hosts = %#v, want the null device and no global file", disposable.KnownHosts)
	}
}

// 展開できない UserKnownHostsFile は、ホスト鍵の照合のときにだけ断る。読み飛ばすと、
// そこにある鍵と照合しないまま未知のホストとして受け入れることになる。Target の
// 組み立てまで失敗させると、認証の束縛が計算できず、設定の保存まで止まる。
func TestAnUnexpandableKnownHostsFileRefusesOnlyTheHostKeyCheck(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"broken": {
			"hostname": {"broken.example"}, "port": {"22"}, "user": {"deploy"},
			"userknownhostsfile": {"~/.ssh/known_hosts.d/${SSHC_UNSET}"},
		},
	})
	broken, err := sshclient.NewTarget("broken", resolve, testFacts)
	if err != nil {
		t.Fatalf("NewTarget = %v, want a target whose host key check refuses", err)
	}
	if broken.AuthenticationBinding() == "" {
		t.Error("AuthenticationBinding is empty")
	}
	read := func(string) ([]byte, error) { return nil, nil }
	if _, err := (sshclient.HostKeys{Read: read}).Knows(broken); !errors.Is(err, sshclient.ErrKnownHostsFile) {
		t.Errorf("Knows = %v, want ErrKnownHostsFile", err)
	}
}

// KnownHostsCommand の鍵とは照合できないので、未知に見えるホストを尋ねずに受け入れない。
func TestNewTargetAsksAboutUnknownHostsWhenKnownHostsCommandIsSet(t *testing.T) {
	resolve := resolverFor(map[string]map[string][]string{
		"web": {
			"hostname": {"web.example"}, "port": {"22"}, "user": {"deploy"},
			"stricthostkeychecking": {"accept-new"}, "knownhostscommand": {"/usr/local/bin/hostkeys %H"},
		},
	})
	target, err := sshclient.NewTarget("web", resolve, testFacts)
	if err != nil {
		t.Fatal(err)
	}
	if target.Strict != "ask" {
		t.Errorf("Strict = %q, want ask", target.Strict)
	}
	noticed := false
	for _, notice := range target.Notices {
		noticed = noticed || notice.Keyword == "knownhostscommand"
	}
	if !noticed {
		t.Errorf("notices = %#v, want one about KnownHostsCommand", target.Notices)
	}
}
