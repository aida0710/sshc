//go:build claude_code_qa && unix

package claudecode

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"testing"
)

// 見本のフォルダである。質問と許可の画面は、エンジンと Web の両方の判定が読む。入力欄の画面と、作業中の画面は Web
// だけが読む。作業中の画面は、書きかけの返事が読めるもの、API の再試行が読めるもの、返事を終えたか止められて、
// バックグラウンドのものを待っているもの、どれも出ていないものに分ける。
const (
	folderQuestion       = "../../internal/terminal/testdata/claude_code_prompts/question"
	folderPermission     = "../../internal/terminal/testdata/claude_code_prompts/permission"
	folderNone           = "../../internal/terminal/testdata/claude_code_prompts/none"
	folderInputEmpty     = "../../web/src/conversation/testdata/claude_code_input/empty"
	folderInputTyped     = "../../web/src/conversation/testdata/claude_code_input/typed"
	folderTurnReplying   = "../../web/src/conversation/testdata/claude_code_turn/replying"
	folderTurnRetrying   = "../../web/src/conversation/testdata/claude_code_turn/retrying"
	folderTurnBackground = "../../web/src/conversation/testdata/claude_code_turn/background"
	folderTurnNeither    = "../../web/src/conversation/testdata/claude_code_turn/neither"
)

// styledFolders は、薄い字と反転を見る判定（入力欄の読み取り）を通る見本のフォルダである。ここには、エスケープ
// シーケンスごと書く。
var styledFolders = map[string]bool{
	folderInputEmpty: true, folderInputTyped: true,
	folderTurnReplying: true, folderTurnRetrying: true, folderTurnBackground: true, folderTurnNeither: true,
}

var versionNumber = regexp.MustCompile(`\d+\.\d+\.\d+`)

func claudeCodeVersion(t *testing.T) string {
	t.Helper()
	output, err := exec.Command("claude", "--version").Output()
	version := versionNumber.FindString(string(output))
	if err != nil || version == "" {
		t.Fatalf("claude --version said %q (%v)", output, err)
	}
	return version
}

// TestCaptureEveryScene は、本物の Claude Code をそれぞれの画面まで進め、見本のフォルダに書く。画面まで進まなければ
// 落ちる。書いた見本を判定が読めるかは、make qa-claude-code が続けて流す Go と Web のテストが見る。
func TestCaptureEveryScene(t *testing.T) {
	version := claudeCodeVersion(t)
	for _, scene := range scenes {
		for _, size := range scene.sizes {
			t.Run(fmt.Sprintf("%s/%dx%d", scene.name, size.columns, size.rows), func(t *testing.T) {
				t.Parallel()
				s := startClaudeCode(t, claudeCodeStart{size: size, messages: scene.messages(), arguments: scene.arguments, streamsText: scene.streamsText})
				scene.play(s)
				screen, extension := s.text(), "txt"
				if styledFolders[scene.folder] {
					screen, extension = s.styledText(), "ansi"
				}
				name := fmt.Sprintf("%s-%s-%dx%d.%s", scene.name, version, size.columns, size.rows, extension)
				if err := os.MkdirAll(scene.folder, 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(filepath.Join(scene.folder, name), []byte(screen), 0o644); err != nil {
					t.Fatal(err)
				}
			})
		}
	}
}
