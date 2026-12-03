package claudecode

import (
	"os"
	"path/filepath"
)

// ConfigDirectory は、このユーザーの Claude Code の設定のフォルダを返す。Claude Code と同じく、
// CLAUDE_CONFIG_DIR があればそれを、無ければ ~/.claude を使う。
func ConfigDirectory() (string, error) {
	if directory := os.Getenv("CLAUDE_CONFIG_DIR"); directory != "" {
		return directory, nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".claude"), nil
}
