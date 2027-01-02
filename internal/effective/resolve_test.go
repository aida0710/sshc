package effective_test

import (
	"slices"
	"strings"
	"testing"

	"sshc/internal/config"
	"sshc/internal/effective"
)

func resolveFacts() effective.LocalFacts {
	return effective.LocalFacts{User: "aida", Home: testHome, Hostname: "mac.local", UID: "501"}
}

func TestResolveAnswersWithTheValuesTheConnectionUses(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host bastion\n" +
			"\tHostName 203.0.113.10\n" +
			"\tUser ops\n" +
			"\nHost *\n" +
			"\tPort 2222\n",
	})

	resolution := effective.Resolve(graph, "bastion", resolveFacts())
	values, refusals := resolution.Values, resolution.Refusals
	if len(refusals) != 0 {
		t.Fatalf("refusals = %#v", refusals)
	}
	if values.First("hostname") != "203.0.113.10" || values.First("user") != "ops" {
		t.Errorf("values = %#v", values.Entries)
	}
	// catch-all の値も届く。最初の値が勝つ規則は、ブロックをまたいでも同じである。
	if values.First("port") != "2222" {
		t.Errorf("port = %q, want the wildcard block's value", values.First("port"))
	}
}

func TestResolveFillsOnlyTheDefaultsItOwns(t *testing.T) {
	graph := graphFor(t, map[string]string{testConfig: "Host bare\n\tCompression yes\n"})

	resolution := effective.Resolve(graph, "bare", resolveFacts())
	values, refusals := resolution.Values, resolution.Refusals
	if len(refusals) != 0 {
		t.Fatalf("refusals = %#v", refusals)
	}
	if values.First("hostname") != "bare" {
		t.Errorf("hostname = %q, want the alias", values.First("hostname"))
	}
	if values.First("user") != "aida" {
		t.Errorf("user = %q, want the local account", values.First("user"))
	}
	if values.First("port") != "22" {
		t.Errorf("port = %q", values.First("port"))
	}
	// 書かれている他のキーワードはそのまま返る。
	if values.First("compression") != "yes" {
		t.Errorf("compression = %q", values.First("compression"))
	}
	// 誰も書いていないキーワードは現れない。OpenSSH の既定値表は持たない。
	if _, present := values.Entries["serveraliveinterval"]; present {
		t.Errorf("a keyword nobody wrote must not appear: %#v", values.Entries)
	}
}

// 積み上がるキーワードは、書かれた順にすべて残る。
func TestResolveAccumulatesTheKeywordsOpenSSHAccumulates(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host bastion\n" +
			"\tIdentityFile ~/.ssh/a\n" +
			"\tIdentityFile ~/.ssh/b\n" +
			"\tUser first\n" +
			"\tUser second\n",
	})

	values := effective.Resolve(graph, "bastion", resolveFacts()).Values
	if got := values.All("identityfile"); len(got) != 2 || got[0] != "~/.ssh/a" || got[1] != "~/.ssh/b" {
		t.Errorf("identityfile = %#v, want both in order", got)
	}
	if got := values.All("user"); len(got) != 1 || got[0] != "first" {
		t.Errorf("user = %#v, want only the first", got)
	}
}

func TestResolveEvaluatesMatchBlocks(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host db\n" +
			"\tUser ops\n" +
			"Match host db user ops\n" +
			"\tPort 5432\n" +
			"Match host web\n" +
			"\tPort 9999\n",
	})

	resolution := effective.Resolve(graph, "db", resolveFacts())
	values, refusals := resolution.Values, resolution.Refusals
	if len(refusals) != 0 {
		t.Fatalf("refusals = %#v", refusals)
	}
	// 一致した Match は値を寄与する。
	if values.First("port") != "5432" {
		t.Errorf("port = %q, want the matching block's value", values.First("port"))
	}
}

// 解決器は何も実行しない。exec の結果に依存する設定は、値を推測しない。
func TestResolveRefusesWhatItWillNotEvaluate(t *testing.T) {
	for _, test := range []struct {
		name     string
		contents string
		want     string
	}{
		{
			"match exec",
			"Match exec \"true\"\n\tUser hidden\n\nHost bastion\n\tUser ops\n",
			effective.RefusalMatchExec,
		},
		{
			"match final",
			"Match final\n\tUser late\n\nHost bastion\n\tUser ops\n",
			effective.RefusalMatchFinal,
		},
		{
			"canonicalize",
			"Host bastion\n\tCanonicalizeHostname yes\n\tUser ops\n",
			effective.RefusalCanonicalize,
		},
		{
			"canonicalize before no",
			"Host bastion\n\tCanonicalizeHostname yes\n\tUser ops\n\nHost *\n\tCanonicalizeHostname no\n",
			effective.RefusalCanonicalize,
		},
	} {
		graph := graphFor(t, map[string]string{testConfig: test.contents})
		resolution := effective.Resolve(graph, "bastion", resolveFacts())
		values, refusals := resolution.Values, resolution.Refusals

		if len(refusals) == 0 || refusals[0].Code != test.want {
			t.Errorf("%s: refusals = %#v, want %s", test.name, refusals, test.want)
			continue
		}
		// 部分的な結果を暗黙に返さない。
		if len(values.Entries) != 0 {
			t.Errorf("%s: a refused configuration carried values: %#v", test.name, values.Entries)
		}
	}
}

// CanonicalizeHostname no は既定なので、書いてあっても拒む理由にならない。先に no を読んでいれば、あとの Host * の yes は
// 効かない。
func TestResolveAcceptsCanonicalisationTurnedOff(t *testing.T) {
	for name, contents := range map[string]string{
		"no":                  "Host bastion\n\tCanonicalizeHostname no\n\tUser ops\n",
		"false":               "Host bastion\n\tCanonicalizeHostname false\n\tUser ops\n",
		"no before yes":       "Host bastion\n\tCanonicalizeHostname no\n\tUser ops\n\nHost *\n\tCanonicalizeHostname yes\n",
		"false before always": "Host bastion\n\tCanonicalizeHostname false\n\tUser ops\n\nHost *\n\tCanonicalizeHostname always\n",
	} {
		t.Run(name, func(t *testing.T) {
			graph := graphFor(t, map[string]string{testConfig: contents})

			resolution := effective.Resolve(graph, "bastion", resolveFacts())
			if len(resolution.Refusals) != 0 {
				t.Fatalf("refusals = %#v", resolution.Refusals)
			}
			if got := resolution.Values.First("user"); got != "ops" {
				t.Errorf("user = %q", got)
			}
		})
	}
}

func TestResolveExpandsTokensAfterTheValuesAreKnown(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host bastion\n" +
			"\tHostName %h.example.com\n" +
			"\tUser ops\n" +
			"\tPort 2222\n" +
			"\tIdentityFile %d/.ssh/%r@%h:%p\n",
	})

	resolution := effective.Resolve(graph, "bastion", resolveFacts())
	values, refusals := resolution.Values, resolution.Refusals
	if len(refusals) != 0 {
		t.Fatalf("refusals = %#v", refusals)
	}
	// HostName の中の %h は元の alias を指す。自分自身は参照しない。
	if values.First("hostname") != "bastion.example.com" {
		t.Errorf("hostname = %q", values.First("hostname"))
	}
	// IdentityFile のトークンは展開しない。ssh -G もそうする。OpenSSH が
	// それを展開するのは接続する瞬間であって、設定を読み終えた時点ではない。
	// ここで展開すると、設定について報告する値が ssh の報告とずれる。
	if values.First("identityfile") != "%d/.ssh/%r@%h:%p" {
		t.Errorf("identityfile = %q, want it unexpanded", values.First("identityfile"))
	}
}

// 展開するキーワードの中に展開できないトークンがあれば、暗黙に残さない。その
// 文字列はホスト名としてそのまま使われてしまう。
func TestResolveRefusesATokenItCannotExpand(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host bastion\n\tHostName %C.example.com\n",
	})

	resolution := effective.Resolve(graph, "bastion", resolveFacts())
	values, refusals := resolution.Values, resolution.Refusals
	if len(refusals) != 1 || refusals[0].Code != effective.RefusalUnknownToken {
		t.Fatalf("refusals = %#v", refusals)
	}
	if len(values.Entries) != 0 {
		t.Errorf("a refused configuration carried values: %#v", values.Entries)
	}
}

// トークンを受け取らないキーワードの値は、% を含んでいてもそのまま返る。
func TestResolveLeavesPercentAloneWhereOpenSSHDoes(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host bastion\n\tSetEnv PROMPT=100%%\n",
	})

	resolution := effective.Resolve(graph, "bastion", resolveFacts())
	values, refusals := resolution.Values, resolution.Refusals
	if len(refusals) != 0 {
		t.Fatalf("refusals = %#v", refusals)
	}
	if values.First("setenv") != "PROMPT=100%%" {
		t.Errorf("setenv = %q, want it untouched", values.First("setenv"))
	}
}

// FuzzResolve は、任意の設定テキストに対して解決器が全域であることを確かめる。
//
// `ssh -G` の出力パーサをファズしていたのは、こちらが制御しないプログラムから
// バイト列が届いていたからである。権威が移ったいま、こちらが制御しない入力は
// ユーザーが書いた `~/.ssh/config` そのものである。不変条件は 2 つ。panic しない
// こと、そして部分的な結果を返さないこと。拒んだなら値は空でなければならず、
// 応答したなら接続に要る 3 つが揃っていなければならない。
func FuzzResolve(f *testing.F) {
	for _, seed := range []string{
		"",
		"Host bastion\n\tHostName 203.0.113.10\n",
		"Host *\n\tUser deploy\n\tPort %p\n",
		"Match exec \"true\"\n\tUser hidden\n",
		"Match\n",
		"Host\n",
		"Host bastion\n\tHostName %C\n",
		"Host bastion\n\tCanonicalizeHostname yes\n",
		"Include\n\nHost bastion\n\tIdentityFile %d/%r/%h/%p/%%\n",
		strings.Repeat("Host a\n\tUser b\n", 512),
	} {
		f.Add(seed)
	}

	f.Fuzz(func(t *testing.T, contents string) {
		resolver := config.Resolver{
			Loader: fakeLoader{files: map[string]string{testConfig: contents}},
			Home:   testHome,
			Root:   testRoot,
			Tokens: map[byte]string{'d': testHome},
		}
		graph, err := resolver.Resolve(testConfig)
		if err != nil {
			return
		}

		resolution := effective.Resolve(graph, "bastion", resolveFacts())
		if len(resolution.Refusals) > 0 {
			if len(resolution.Values.Entries) != 0 {
				t.Fatalf("a refusal carried values: %#v", resolution.Values.Entries)
			}
			return
		}
		for _, keyword := range []string{"hostname", "user", "port"} {
			if resolution.Values.First(keyword) == "" {
				t.Fatalf("accepted without %s: %#v", keyword, resolution.Values.Entries)
			}
		}
	})
}

// OpenSSH は ProxyCommand と ProxyJump のうち先に受理した方だけを使い、後から来た
// 方を黙って捨てる。捨てた行は解決の印として残し、書いた本人に見せる。
func TestResolveKeepsWhicheverOfProxyCommandAndProxyJumpCameFirst(t *testing.T) {
	for _, test := range []struct {
		name         string
		contents     string
		proxyCommand string
		proxyJump    string
		ignored      bool
	}{
		{
			name:      "jump first hides the command",
			contents:  "Host a\n\tHostName 198.51.100.9\n\tProxyJump gateway\n\tProxyCommand /usr/bin/nc %h %p\n",
			proxyJump: "gateway", ignored: true,
		},
		{
			name:         "command first hides the jump",
			contents:     "Host a\n\tHostName 198.51.100.9\n\tProxyCommand /usr/bin/nc %h %p\n\tProxyJump gateway\n",
			proxyCommand: "/usr/bin/nc %h %p", ignored: true,
		},
		{
			name:      "a catch-all command after a jump is ignored too",
			contents:  "Host a\n\tHostName 198.51.100.9\n\tProxyJump gateway\nHost *\n\tProxyCommand /usr/bin/nc %h %p\n",
			proxyJump: "gateway", ignored: true,
		},
		{
			name:         "ProxyJump none does not hide a later command",
			contents:     "Host a\n\tHostName 198.51.100.9\n\tProxyJump none\n\tProxyCommand /usr/bin/nc %h %p\n",
			proxyCommand: "/usr/bin/nc %h %p", proxyJump: "none",
		},
		{
			name:         "ProxyCommand none still hides a later jump",
			contents:     "Host a\n\tHostName 198.51.100.9\n\tProxyCommand none\n\tProxyJump gateway\n",
			proxyCommand: "none", ignored: true,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			graph := graphFor(t, map[string]string{testConfig: test.contents})
			resolution := effective.Resolve(graph, "a", effective.LocalFacts{})
			if len(resolution.Refusals) != 0 {
				t.Fatalf("refusals = %#v", resolution.Refusals)
			}
			if got := resolution.Values.First("proxycommand"); got != test.proxyCommand {
				t.Errorf("proxycommand = %q, want %q", got, test.proxyCommand)
			}
			if got := resolution.Values.First("proxyjump"); got != test.proxyJump {
				t.Errorf("proxyjump = %q, want %q", got, test.proxyJump)
			}
			_, noted := codesOf(resolution.Notes)[effective.ComplexityProxyIgnored]
			if noted != test.ignored {
				t.Errorf("proxy_ignored noted = %v, want %v: %#v", noted, test.ignored, resolution.Notes)
			}
		})
	}
}

// OpenSSH 8.7 以降は、語の先頭の # から後ろをコメントとして捨て、引用符を外す。行の
// 残りを値にする ProxyCommand と RemoteCommand だけは、コメントも引用符も残す。SetEnv と
// SendEnv は引数のひとつずつが値である。期待値は ssh -G（OpenSSH 10.2p1）の出力である。
// ssh の無いマシンでも、この規則が崩れたら落ちるようにする。
func TestResolveDropsTrailingCommentsAndQuotesExceptFromCommands(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host office\n" +
			"\tHostName Office.Example.COM # front door\n" +
			"\tPort \"2222\"\n" +
			"\tUser ops # on call\n" +
			"\tIdentityFile \"~/.ssh/office key\" # laptop\n" +
			"\tRemoteCommand tmux new -A -s \"main\"  # attach\n" +
			"\tProxyCommand nc %h %p # \"quoted\"\n" +
			"\tSetEnv X=\"a b\" ONE=1 # tail\n" +
			"\tSendEnv LANG LC_*\n",
	})

	values := effective.Resolve(graph, "office", resolveFacts()).Values

	for keyword, want := range map[string][]string{
		"hostname":      {"office.example.com"},
		"port":          {"2222"},
		"user":          {"ops"},
		"identityfile":  {"~/.ssh/office key"},
		"remotecommand": {`tmux new -A -s "main"  # attach`},
		"proxycommand":  {`nc %h %p # "quoted"`},
		"setenv":        {"X=a b", "ONE=1"},
		"sendenv":       {"LANG", "LC_*"},
	} {
		if got := values.All(keyword); !slices.Equal(got, want) {
			t.Errorf("%s = %q, want %q", keyword, got, want)
		}
	}
}

// 確定した HostName は ASCII の英字を小文字にする。alias から来た HostName も、%h を
// 展開した HostName も同じである。アドレスのリテラルと、ASCII でない英字（全角）は
// そのまま残る。期待値は ssh -G（OpenSSH 10.2p1）の出力である。
func TestResolveLowersOnlyTheASCIILettersOfTheResolvedHostName(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host six\n\tHostName 2001:DB8::1\n" +
			"Host wide\n\tHostName Ｗeb.Example\n" +
			"Host EDGE\n\tHostName %h.Example.com\n",
	})

	for alias, want := range map[string]string{
		"six":          "2001:DB8::1",
		"wide":         "Ｗeb.example",
		"EDGE":         "edge.example.com",
		"Bare.Example": "bare.example",
	} {
		if got := effective.Resolve(graph, alias, resolveFacts()).Values.First("hostname"); got != want {
			t.Errorf("hostname of %s = %q, want %q", alias, got, want)
		}
	}
}
