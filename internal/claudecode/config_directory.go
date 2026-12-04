package claudecode

import (
	"errors"
	"os"
	"path/filepath"
)

// configDirectoryVariable は、Claude Code に設定のフォルダを渡す環境変数である。
const configDirectoryVariable = "CLAUDE_CONFIG_DIR"

var errRelativeConfigDirectory = errors.New("claudecode: the process was given a relative config directory")

// ProcessConfigDirectory は、番号 processID の Claude Code が使っている設定のフォルダを返す。
//
// Claude Code は、自分の環境変数の CLAUDE_CONFIG_DIR を使い、空なら ~/.claude を使う。シェルの設定やエイリアスで
// Claude Code にだけ別のフォルダを渡す使い方があるので、エンジンの環境変数ではなく、そのプロセスの環境変数を読む。
// プロセスの環境変数を読めない OS とプロセスでは、エンジンと同じ値を渡されていると見なす。
func ProcessConfigDirectory(processID int) (string, error) {
	value, err := processVariable(processID, configDirectoryVariable)
	if err != nil {
		value = os.Getenv(configDirectoryVariable)
	}
	if value == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(home, ".claude"), nil
	}
	// 相対の場所は、Claude Code が起動したときの作業フォルダから数えるもので、ここでは決められない。
	if !filepath.IsAbs(value) {
		return "", errRelativeConfigDirectory
	}
	return value, nil
}
