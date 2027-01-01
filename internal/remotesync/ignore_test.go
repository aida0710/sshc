package remotesync_test

import (
	"errors"
	"strings"
	"testing"

	"sshc/internal/remotesync"
)

func TestDefaultIgnoreRulesCoverPortableNoiseAndSSHState(t *testing.T) {
	rules, err := remotesync.CompileIgnoreRules([]byte(remotesync.DefaultIgnoreDocument))
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{
		".DS_Store", "connections/work/.DS_Store", "Thumbs.db",
		"keys/group/desktop.ini", "config.bak", "nested/config.tmp", "edit.lock",
		"authorized_keys", "known_hosts", "known_hosts.old",
		"nested/authorized_keys", "nested/known_hosts", "nested/known_hosts.old",
		"authorized_keys2", "known_hosts2", "known_hosts2.old", "environment", "rc",
		"nested/authorized_keys2", "nested/known_hosts2", "nested/known_hosts2.old",
	} {
		if !rules.Match(path) {
			t.Errorf("default rules do not ignore %q", path)
		}
	}
	for _, path := range []string{
		"config", "known_hosts.custom", "authorized_keys.custom", "keys/work/id_ed25519", remotesync.IgnorePath,
		"nested/environment", "nested/rc", "environment.custom", "rc.custom",
		"authorized_keys2.custom", "known_hosts2.custom",
		remotesync.TravelPath, remotesync.SnippetsPath,
	} {
		if rules.Match(path) {
			t.Errorf("default rules ignore %q", path)
		}
	}
}

func TestBroadIgnoreRuleCannotDisableLogicalSecretDocuments(t *testing.T) {
	rules, err := remotesync.CompileIgnoreRules([]byte("*\n"))
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{remotesync.IgnorePath, remotesync.TravelPath, remotesync.SnippetsPath} {
		if rules.Match(path) {
			t.Errorf("control path %q was ignored", path)
		}
	}
}

func TestIgnoreRulesUseLastMatchAndGitignoreWildcards(t *testing.T) {
	rules, err := remotesync.CompileIgnoreRules([]byte("cache/\n*.tmp\n!keep.tmp\nkeys/**/scratch?.bin\n"))
	if err != nil {
		t.Fatal(err)
	}
	checks := map[string]bool{
		"cache/data": true, "nested/cache/data": true,
		"nested/file.tmp": true, "nested/keep.tmp": false,
		"keys/a/b/scratch1.bin": true, "keys/a/b/scratch12.bin": false,
	}
	for path, want := range checks {
		if got := rules.Match(path); got != want {
			t.Errorf("Match(%q) = %v, want %v", path, got, want)
		}
	}
}

// 規則をバイトごとに読むと、日本語などの文字は別の文字になり、除外したはずの秘密鍵が送られる。
func TestIgnoreRulesMatchNamesOutsideASCII(t *testing.T) {
	for _, test := range []struct {
		name     string
		document string
		path     string
		want     bool
	}{
		{name: "an exact path", document: "/仕事用.pem\n", path: "仕事用.pem", want: true},
		{name: "another name of the same length", document: "/仕事用.pem\n", path: "自宅用.pem", want: false},
		{name: "every file below a directory", document: "connections/仕事/\n", path: "connections/仕事/config", want: true},
		{name: "a wildcard next to the characters", document: "仕事*.pem\n", path: "keys/仕事用.pem", want: true},
		{name: "one character for a question mark", document: "仕?用.pem\n", path: "仕事用.pem", want: true},
		{name: "a file brought back by an exclamation mark", document: "*.txt\n!/メモ.txt\n", path: "メモ.txt", want: false},
		{name: "a character after a backslash", document: "/\\メモ.txt\n", path: "メモ.txt", want: true},
		{name: "an accented letter", document: "/café.pem\n", path: "café.pem", want: true},
		{name: "an emoji", document: "/🔑.pem\n", path: "🔑.pem", want: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			rules, err := remotesync.CompileIgnoreRules([]byte(test.document))
			if err != nil {
				t.Fatal(err)
			}
			if got := rules.Match(test.path); got != test.want {
				t.Fatalf("Match(%q) with %q = %v, want %v", test.path, test.document, got, test.want)
			}
		})
	}
}

// Shift_JIS で保存した .sshcignore があっても、規則を読めないことにして同期を止めない。
func TestIgnoreRulesWithBytesOutsideUTF8MatchOnlyTheSameKindOfName(t *testing.T) {
	const shiftJISMemo = "\x83\x81\x83\x82.txt"
	rules, err := remotesync.CompileIgnoreRules([]byte("/" + shiftJISMemo + "\n*.log\n"))
	if err != nil {
		t.Fatalf("CompileIgnoreRules = %v", err)
	}
	checks := map[string]bool{shiftJISMemo: true, "メモ.txt": false, "memo.txt": false, "edit.log": true}
	for path, want := range checks {
		if got := rules.Match(path); got != want {
			t.Errorf("Match(%q) = %v, want %v", path, got, want)
		}
	}
}

func TestIgnoreRulesRejectMalformedOrOversizedDocuments(t *testing.T) {
	for _, document := range [][]byte{
		[]byte("broken[\n"),
		[]byte("[z-a]\n"),
		[]byte("trailing\\\n"),
		[]byte("!\n"),
		[]byte(strings.Repeat("x", remotesync.MaxIgnoreBytes+1)),
	} {
		if _, err := remotesync.CompileIgnoreRules(document); !errors.Is(err, remotesync.ErrInvalidIgnoreRules) {
			t.Errorf("CompileIgnoreRules(%q) = %v", document[:min(len(document), 20)], err)
		}
	}
}
