package main

import (
	"bytes"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sshc/internal/platform/windowsacl/acltest"
)

func TestTUIFiltersAcrossAliasUserAndHostname(t *testing.T) {
	hosts := []tuiHost{
		{Alias: "bastion-prod", Hostname: "203.0.113.10", User: "ops", Tags: []string{"eu", "jump"}},
		{Alias: "database", Hostname: "db.internal", User: "postgres", Port: "5432"},
	}
	for query, want := range map[string]string{
		"bast":     "bastion-prod",
		"postgres": "database",
		"internal": "database",
		"ops 203":  "bastion-prod",
		"jump":     "bastion-prod",
		"5432":     "database",
	} {
		got := filterTUIHosts(hosts, query)
		if len(got) != 1 || got[0].Alias != want {
			t.Errorf("filter(%q) = %#v, want %q", query, got, want)
		}
	}
}

func TestTUIRenderKeepsSelectionVisible(t *testing.T) {
	hosts := make([]tuiHost, 10)
	for index := range hosts {
		hosts[index].Alias = fmt.Sprintf("host-%02d", index)
	}
	model := &tuiModel{hosts: hosts, selected: 9}
	var output bytes.Buffer
	renderTUI(&output, model, 80, 10)
	if !strings.Contains(output.String(), "\x1b[7m  host-09") {
		t.Fatalf("selected host was not visible:\n%s", output.String())
	}
	// 画面に収まらなかった分を暗黙に落とすと、見えている分がすべてに見える。
	if !strings.Contains(output.String(), "7 more") {
		t.Errorf("the hosts that did not fit were not counted:\n%s", output.String())
	}
}

// 折り返した行は選択の反転表示を次の行へこぼす。行はターミナルの幅で終わらなければ
// ならない。
func TestTUIRenderFitsTheTerminalWidth(t *testing.T) {
	model := &tuiModel{hosts: []tuiHost{{
		Alias:    "very-long-alias-name-that-exceeds-the-column-width",
		Hostname: "host.example.internal",
		User:     "administrator",
	}}}
	var output bytes.Buffer
	renderTUI(&output, model, 40, 24)
	for _, line := range strings.Split(withoutTUIStyling(output.String()), "\r\n") {
		if len([]rune(line)) > 40 {
			t.Errorf("line is %d columns wide: %q", len([]rune(line)), line)
		}
	}
}

// withoutTUIStyling は、renderTUI 自身が書く制御シーケンスを取り除き、画面に
// 見える文字だけを残す。
func withoutTUIStyling(screen string) string {
	return strings.NewReplacer("\x1b[H\x1b[2J", "", "\x1b[1m", "", "\x1b[7m", "",
		"\x1b[36m", "", "\x1b[2m", "", "\x1b[0m", "").Replace(screen)
}

// ssh_config と metadata.json の値に含まれた制御文字は、そのままターミナルへ
// 届くと画面やウィンドウタイトル、クリップボードを書き換えられる。
func TestTUIRenderShowsControlCharactersFromConfigAsText(t *testing.T) {
	model := &tuiModel{hosts: []tuiHost{{
		Alias:    "alpha\x1b[2J",
		Hostname: "alpha.example\x1b]0;title\x07",
		User:     "ops\x1b]52;c;cGF5bG9hZA==\x07",
		Port:     "22\u009b1m",
		Tags:     []string{"eu\x1b[31m", "jump"},
	}}}
	var output bytes.Buffer
	renderTUI(&output, model, 200, 24)
	screen := withoutTUIStyling(output.String())
	if strings.ContainsAny(screen, "\x1b\x07\u009b") {
		t.Fatalf("the screen carries raw control characters: %q", screen)
	}
	for _, shown := range []string{`alpha\u001B[2J`, `ops\u001B]52;c;cGF5bG9hZA==\u0007@`, `[eu\u001B[31m jump]`} {
		if !strings.Contains(screen, shown) {
			t.Errorf("screen = %q, want it to show %q", screen, shown)
		}
	}
}

func TestTUIModelSearchesMovesAndChooses(t *testing.T) {
	model := &tuiModel{hosts: []tuiHost{{Alias: "alpha"}, {Alias: "bastion"}, {Alias: "beta"}}}
	model.feed([]byte("b"))
	if got := model.visible(); len(got) != 2 {
		t.Fatalf("visible = %#v", got)
	}
	model.feed([]byte("\x1b[B"))
	alias, done := model.feed([]byte("\r"))
	if !done || alias != "beta" {
		t.Fatalf("enter = %q, %v", alias, done)
	}
}

// 扱わないキーは、そのシーケンスの終端まで読み捨てなければならない。そうしないと
// Delete が "~" を、Ctrl-矢印が ";5A" を検索語へ書き込む。
func TestTUIDiscardsWholeEscapeSequences(t *testing.T) {
	for _, sequence := range []string{"\x1b[3~", "\x1b[1;5A", "\x1b[200~", "\x1bOP", "\x1bx"} {
		model := &tuiModel{hosts: []tuiHost{{Alias: "alpha"}}}
		if alias, done := model.feed([]byte(sequence)); done {
			t.Errorf("feed(%q) ended the picker with %q", sequence, alias)
		}
		if model.query != "" {
			t.Errorf("feed(%q) left %q in the search field", sequence, model.query)
		}
	}
	// 同じ読み取りに続く文字は、シーケンスの後ろから入力として届く。
	model := &tuiModel{hosts: []tuiHost{{Alias: "alpha"}}}
	model.feed([]byte("\x1b[3~al"))
	if model.query != "al" {
		t.Errorf("query = %q, want \"al\"", model.query)
	}
}

// Esc は、それ自体がキーであり、同時にすべての矢印キーの先頭でもある。読み取りの
// 最後のバイトであるときだけ、キーとして押されたと分かる。
func TestTUIEscapeAloneCancelsButArrowKeysDoNot(t *testing.T) {
	model := &tuiModel{hosts: []tuiHost{{Alias: "alpha"}, {Alias: "beta"}}}
	if alias, done := model.feed([]byte("\x1b")); !done || alias != "" {
		t.Errorf("Esc = %q, %v, want a cancelled picker", alias, done)
	}
	if _, done := model.feed([]byte("\x1b[A")); done {
		t.Error("an arrow key cancelled the picker")
	}
}

// 検索語の 1 文字は 1 バイトとは限らない。バイト単位で消すと、同じターミナルが
// そのまま表示する文字を壊す。
func TestTUIBackspaceRemovesAWholeCharacter(t *testing.T) {
	model := &tuiModel{hosts: []tuiHost{{Alias: "alpha"}}}
	model.feed([]byte("東京"))
	model.feed([]byte{127})
	if model.query != "東" {
		t.Errorf("query = %q, want \"東\"", model.query)
	}
}

func TestTUILoadsConcreteHostsAndSortsByAlias(t *testing.T) {
	home := t.TempDir()
	ssh := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(ssh, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(ssh, "config"), []byte(
		"Host alpha\n  HostName alpha.example\nHost bastion\n  HostName 203.0.113.10\n  User ops\n  Port 2222\nHost *\n"),
		0o600); err != nil {
		t.Fatal(err)
	}
	metadata := `{"schemaVersion":9,"hosts":[` +
		`{"identity":{"path":"config","alias":"bastion"},"tags":["eu"]}]}`
	acltest.WritePrivateFile(t, filepath.Join(ssh, "sshc", "metadata.json"), []byte(metadata))
	var stderr bytes.Buffer
	hosts, err := loadTUIHosts(home, &stderr)
	if err != nil {
		t.Fatal(err)
	}
	if stderr.Len() != 0 {
		t.Errorf("stderr = %q", stderr.String())
	}
	if len(hosts) != 2 || hosts[0].Alias != "alpha" || hosts[1].Alias != "bastion" {
		t.Fatalf("hosts = %#v", hosts)
	}
	if hosts[1].Hostname != "203.0.113.10" || hosts[1].User != "ops" || hosts[1].Port != "2222" {
		t.Errorf("bastion = %#v", hosts[1])
	}
	if len(hosts[1].Tags) != 1 || hosts[1].Tags[0] != "eu" {
		t.Errorf("tags = %#v", hosts[1].Tags)
	}
}

// 読めない設定は空の設定ではない。一覧と選択画面が、そこで違うことを言っては
// ならない。
func TestTUIReportsAConfigItCannotRead(t *testing.T) {
	home := t.TempDir()
	ssh := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(ssh, 0o700); err != nil {
		t.Fatal(err)
	}
	configPath := filepath.Join(ssh, "config")
	if err := os.WriteFile(configPath, []byte("Host alpha\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	denyConfigRead(t, configPath)
	if _, err := loadTUIHosts(home, io.Discard); err == nil || !strings.Contains(err.Error(), "cannot read") {
		t.Fatalf("loadTUIHosts = %v, want the unreadable config to be reported", err)
	}
}

// 選んでも runConnect が断る alias を並べると、選んだ後で接続できないと分かる。
// `sshc list` と同じく一覧から外し、外した理由を伝える。
func TestTUILeavesOutAliasesThatCannotBeConnected(t *testing.T) {
	home := t.TempDir()
	ssh := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(ssh, 0o700); err != nil {
		t.Fatal(err)
	}
	config := "Host $(id)\n  HostName evil.example\nHost alpha\n  HostName alpha.example\nHost \x1b[2Jboom\n"
	if err := os.WriteFile(filepath.Join(ssh, "config"), []byte(config), 0o600); err != nil {
		t.Fatal(err)
	}
	var stderr bytes.Buffer
	hosts, err := loadTUIHosts(home, &stderr)
	if err != nil {
		t.Fatal(err)
	}
	if len(hosts) != 1 || hosts[0].Alias != "alpha" {
		t.Fatalf("hosts = %#v, want only alpha", hosts)
	}
	if !strings.Contains(stderr.String(), "$(id)") {
		t.Errorf("stderr = %q, want it to report the skipped alias", stderr.String())
	}
	if strings.ContainsRune(stderr.String(), '\x1b') {
		t.Errorf("stderr = %q, want the escape sequence quoted", stderr.String())
	}
}
