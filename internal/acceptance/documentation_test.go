package acceptance_test

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sshc/internal/secret"
)

// README の操作説明が現在の CLI と一致することを検証する。

func repositoryFile(t *testing.T, parts ...string) string {
	t.Helper()
	path := filepath.Join(append([]string{"..", ".."}, parts...)...)
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", filepath.Join(parts...), err)
	}
	return string(contents)
}

// engine の起動方法と CLI の役割が明記されていることを検証する。
func TestTheReadmeSaysWhoOwnsTheEngine(t *testing.T) {
	t.Parallel()
	readme := repositoryFile(t, "README.md")

	for phrase, why := range map[string]string{
		"sshc engine":          "the way to own an engine from a terminal",
		"sshc vault":           "where passwords are typed",
		"sshc ssh <接続先>":       "how an interactive procedure reaches a host",
		"--non-interactive --": "how a written procedure runs without a terminal",
	} {
		if !strings.Contains(readme, phrase) {
			t.Errorf("README never mentions %q (%s)", phrase, why)
		}
	}

	if !strings.Contains(readme, "引数なしの`sshc`と`sshc open`は、sshcエンジンが停止中ならバックグラウンドで起動し") {
		t.Error("README does not say that bare sshc starts the engine in the background")
	}
	if !strings.Contains(readme, "`sshc stop`") {
		t.Error("README does not say how to stop the background engine")
	}
}

// Vault のタイムアウトと入力の手段が実装と一致することを検証する。
func TestTheReadmeStatesTheVaultRules(t *testing.T) {
	t.Parallel()
	readme := repositoryFile(t, "README.md")

	stated := fmt.Sprintf("%d時間", int(secret.IdleTimeout.Hours()))
	if !strings.Contains(readme, stated) {
		t.Errorf("README does not state the idle timeout %q; internal/secret.IdleTimeout is %v",
			stated, secret.IdleTimeout)
	}
	for _, rule := range []struct {
		text string
		why  string
	}{
		{"Web UIまたは`sshc vault`", "the supported master-password entry points"},
		{"CLIでは対話ターミナルからの入力だけ", "the CLI TTY requirement"},
		{"引数や環境変数", "the inputs rejected by the CLI"},
	} {
		if !strings.Contains(readme, rule.text) {
			t.Errorf("README does not state %s (%q is missing)", rule.why, rule.text)
		}
	}
}

// 裏で起動した engine はログインし直すと残らないので、ログイン時の起動方法を明記する。
func TestTheReadmeSaysHowToStartTheEngineAtLogin(t *testing.T) {
	t.Parallel()
	readme := repositoryFile(t, "README.md")

	for phrase, why := range map[string]string{
		"ターミナルを閉じても動き続けます":     "that the background engine outlives the terminal",
		"sshc service install": "how to start the engine at login",
		"sshc engine":          "how to keep the engine in the current terminal",
	} {
		if !strings.Contains(readme, phrase) {
			t.Errorf("README never mentions %q (%s)", phrase, why)
		}
	}
}
