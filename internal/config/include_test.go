package config

import (
	"errors"
	"path/filepath"
	"strings"
	"testing"
)

// testRoot はワークスペース、testConfig はそのエントリーファイル。testHome と同じく、
// この OS の表記でなければ Resolver は受け取らない。
var (
	testRoot   = filepath.Join(testHome, ".ssh")
	testConfig = filepath.Join(testRoot, "config")
)

func newTestResolver() Resolver {
	return Resolver{
		Home:   testHome,
		Root:   testRoot,
		Tokens: map[byte]string{'d': testHome, 'u': "tester", 'i': "501"},
	}
}

func TestExpandPatternFollowsOpenSSHRules(t *testing.T) {
	resolver := newTestResolver()
	// argument は設定の構文、want はこのファイルシステムのパスである。OpenSSH の
	// Include はどの OS でもスラッシュで書かれ、表記が分かれるのは行き先だけである。
	outside := filepath.Join(testOutside, "ssh_config")
	tests := []struct {
		name     string
		argument string
		want     string
	}{
		{"relative resolves under the ssh directory", "conf.d/*.conf", filepath.Join(testRoot, "conf.d", "*.conf")},
		{"absolute stays absolute", filepath.ToSlash(outside), outside},
		{"tilde uses the home directory", "~/work/config", filepath.Join(testHome, "work", "config")},
		{"bare tilde is the home directory", "~", testHome},
		{"percent d is the home directory", "%d/.ssh/extra", filepath.Join(testHome, ".ssh", "extra")},
		{"double percent is a literal percent", "weird%%name", filepath.Join(testRoot, "weird%name")},
		{"parent segments are cleaned", "conf.d/../other.conf", filepath.Join(testRoot, "other.conf")},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got, err := resolver.expandPattern(test.argument)
			if err != nil {
				t.Fatalf("expandPattern(%q) error = %v", test.argument, err)
			}
			if got != test.want {
				t.Fatalf("expandPattern(%q) = %q, want %q", test.argument, got, test.want)
			}
		})
	}
}

func TestExpandPatternRefusesToGuess(t *testing.T) {
	resolver := newTestResolver()
	refused := []string{"~other/config", "%h/config", "%C.conf", ""}
	if filepath.Separator != '\\' {
		// Off Windows, \ belongs to a file name, so ~\x names a user called \x.
		refused = append(refused, `~\work\config`)
	}
	for _, argument := range refused {
		if got, err := resolver.expandPattern(argument); !errors.Is(err, ErrUnsupportedExpansion) {
			t.Errorf("expandPattern(%q) = %q, %v; want ErrUnsupportedExpansion", argument, got, err)
		}
	}
}

// 期待する値は、`ssh -G`（OpenSSH 10.2p1）で確かめたもの。
func TestAnIncludeExpandsEnvironmentVariables(t *testing.T) {
	resolver := newTestResolver()
	variables := map[string]string{
		"HOSTS": "hosts.d", "WORK": filepath.ToSlash(testOutside), "TILDE": "~", "TOKEN": "%d", "EMPTY": "",
	}
	resolver.LookupEnv = func(name string) (string, bool) {
		value, found := variables[name]
		return value, found
	}
	for argument, want := range map[string]string{
		"${HOSTS}/*.conf":     filepath.Join(testRoot, "hosts.d", "*.conf"),
		"~/${HOSTS}/work":     filepath.Join(testHome, "hosts.d", "work"),
		"${WORK}/config":      filepath.Join(testOutside, "config"),
		"${TILDE}/config":     filepath.Join(testHome, "config"),
		"${TOKEN}.conf":       filepath.Join(testRoot, "%d.conf"),
		"conf.d/a${EMPTY}b":   filepath.Join(testRoot, "conf.d", "ab"),
		"$HOSTS/config":       filepath.Join(testRoot, "$HOSTS", "config"),
		"%d/${HOSTS}/%u.conf": filepath.Join(testHome, "hosts.d", "tester.conf"),
	} {
		got, err := resolver.expandPattern(argument)
		if err != nil || got != want {
			t.Errorf("expandPattern(%q) = %q, %v, want %q", argument, got, err, want)
		}
	}
}

// OpenSSH は、値の無い変数があると設定の全体を読まずに止まる。空の文字列にして読むと、別のファイルを読む。
func TestAnIncludeWithAnUnsetVariableNamesIt(t *testing.T) {
	graph, err := resolverFor(map[string]string{
		testConfig:                            "Include ${SSH_CONFIG_DIR}/hosts.conf\n",
		filepath.Join(testRoot, "hosts.conf"): "Host bastion\n",
	}).Resolve(testConfig)
	if err != nil {
		t.Fatal(err)
	}
	unset := requireDiagnostic(t, graph, DiagnosticIncludeVariableUnset)
	if unset.Detail != "${SSH_CONFIG_DIR}" || unset.Line != 1 || unset.Severity != SeverityWarning {
		t.Errorf("diagnostic = %#v, want a warning that names the variable on line 1", unset)
	}
}

func TestAnIncludeWithABrokenVariableReferenceIsUnsupported(t *testing.T) {
	for _, argument := range []string{"${SSH_CONFIG_DIR/hosts.conf", "${}/hosts.conf"} {
		if got, err := newTestResolver().expandPattern(argument); !errors.Is(err, ErrUnsupportedExpansion) {
			t.Errorf("expandPattern(%q) = %q, %v; want ErrUnsupportedExpansion", argument, got, err)
		}
	}
}

func TestIncludeArgumentsIgnoreOtherDirectives(t *testing.T) {
	file := Parse([]byte("Include a.conf b.conf # note\ninclude\t\"c d.conf\"\nHostName example\n"))
	var collected []string
	for _, line := range file.Lines {
		if line.Kind == LineDirective && EqualKeyword(line.Keyword, "Include") {
			collected = append(collected, line.Values()...)
		}
	}
	want := []string{"a.conf", "b.conf", "c d.conf"}
	if len(collected) != len(want) {
		t.Fatalf("collected = %#v, want %#v", collected, want)
	}
	for index := range want {
		if collected[index] != want[index] {
			t.Fatalf("collected[%d] = %q, want %q", index, collected[index], want[index])
		}
	}
}

// 生成された領域の内側の Include が何にも一致しなかったことは報告しない。
//
// その行を書いたのはこのアプリケーション自身で、宣言されたグループごとに 1 本ずつ
// 置いている。宣言済みで中身が空のグループは、作った直後と最後の接続を出した後の
// 正常な状態であり、application 層は同じ事実を group_empty として持っていて、それを
// 注意としては出さないと決めている。engine が同じことを別の名前で言えば、片方を
// 黙らせた判断が無意味になる。
//
// 領域の外側の Include は引き続き報告する。そちらはユーザーが書いた行であり、何にも
// 一致しないのは打ち間違いの可能性がある。
func TestNoMatchIsNotReportedInsideTheGeneratedRegion(t *testing.T) {
	const start = "# >>> generated"
	const end = "# <<< generated"
	source := start + "\nInclude declared/*.conf\n" + end + "\nInclude by-hand/*.conf\n"
	resolver := Resolver{
		Loader: fakeLoader{files: map[string]string{testConfig: source}},
		Home:   testHome,
		Root:   testRoot,
		GeneratedRegion: func(file *File) (int, int, bool) {
			first, last := -1, -1
			for index, line := range file.Lines {
				switch strings.TrimSpace(line.Text) {
				case start:
					first = index
				case end:
					last = index
				}
			}
			return first, last, first >= 0 && last > first
		},
	}

	graph, err := resolver.Resolve(testConfig)
	if err != nil {
		t.Fatal(err)
	}

	var reported []string
	for _, diagnostic := range graph.Diagnostics {
		if diagnostic.Code == DiagnosticIncludeNoMatch {
			reported = append(reported, diagnostic.Detail)
		}
	}
	if len(reported) != 1 || !strings.Contains(reported[0], "by-hand") {
		t.Fatalf("include_no_match = %v, want only the hand-written include", reported)
	}
}
