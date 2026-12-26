package acceptance_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// allowedToDialUnixSockets は、unix ソケットを開いてよいファイルと、その理由である。
//
// ssh-agent のソケットは、同じマシンの別のユーザーが作り直して待ち受けられる。開いたら
// 相手の持ち主を確かめてから鍵を渡す（keys.dialAgentSocket）。確かめずに開く道が増えると、
// その道から復号済みの鍵や署名の要求が別のユーザーへ届くので、増えたら気づけるよう一覧にする。
var allowedToDialUnixSockets = []string{
	// ssh-agent を開く唯一の場所。開いたソケットの相手の uid を確かめる。
	"internal/keys/agent_unix.go",
	// sshc 自身が作った VPN の中継のソケットを開く。鍵は渡さない。
	"cmd/sshc/vpn_relay.go",
	// systemd の知らせのソケットを開く。場所は、エンジンを起動した systemd が環境変数で渡したものだけを使う。鍵は渡さない。
	"internal/shellhandover/service_notifier_linux.go",
}

func TestOnlyTheNamedFilesDialAUnixSocket(t *testing.T) {
	t.Parallel()
	repository := filepath.Join("..", "..")
	var found []string

	err := filepath.WalkDir(repository, func(path string, entry os.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			switch entry.Name() {
			case ".git", "node_modules", "bin", ".claude", ".worktrees", "dist", ".playwright-browsers", "docs":
				return filepath.SkipDir
			}
			return nil
		}
		name := entry.Name()
		if !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") {
			return nil
		}
		contents, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		if !slices.ContainsFunc(strings.Split(string(contents), "\n"), dialsAUnixSocket) {
			return nil
		}
		relative, err := filepath.Rel(repository, path)
		if err != nil {
			return err
		}
		found = append(found, filepath.ToSlash(relative))
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	for _, path := range found {
		if !slices.Contains(allowedToDialUnixSockets, path) {
			t.Errorf("%s dials a unix socket but is not on the list; add it and say why", path)
		}
	}
	for _, allowed := range allowedToDialUnixSockets {
		if !slices.Contains(found, allowed) {
			t.Errorf("%s is on the list but dials no unix socket any more; take it off", allowed)
		}
	}
}

// dialsAUnixSocket は、その行が unix ソケットを開く呼び出しかを答える。
func dialsAUnixSocket(line string) bool {
	if !strings.Contains(line, `"unix"`) && !strings.Contains(line, `"unixgram"`) {
		return false
	}
	return strings.Contains(line, "Dial(") || strings.Contains(line, "DialContext(") || strings.Contains(line, "DialUnix(")
}
