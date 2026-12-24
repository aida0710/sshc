//go:build claude_code_qa && unix

package claudecode

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"sshc/internal/testwait"
	"sshc/third_party/vt"

	"github.com/creack/pty"
)

const (
	// screenLimit は、Claude Code が次の画面を描くのを待つ上限である。起動には、混んだマシンで十数秒かかる。
	screenLimit = 45 * time.Second
	// screenPollInterval は、画面を見直す間隔である。
	screenPollInterval = 20 * time.Millisecond
	// settledScreen は、画面が描き終わったと見なす、出力の無い長さである。Claude Code は1つの画面を何回かに
	// 分けて描く。
	settledScreen = 500 * time.Millisecond
)

// dummyAPIKey は、手元の Messages API だけに送る、どこにも通らない鍵である。
var dummyAPIKey = "sk-ant-api03-" + strings.Repeat("x", 40)

// approvedKeyLength は、Claude Code が、使ってよいと答えた鍵を設定に覚えるときの、末尾の長さである。
const approvedKeyLength = 20

// session は、PTY で動かしている本物の Claude Code である。
type session struct {
	t        *testing.T
	terminal *os.File
	mutex    sync.Mutex
	screen   *vt.SnapshotEmulator
	drawnAt  time.Time
}

// claudeCodeStart は、Claude Code の起動のしかたである。
type claudeCodeStart struct {
	size      screenSize
	messages  http.Handler
	arguments []string
	// streamsText は、返事を、書き終わる前から画面に出させるかである。
	streamsText bool
}

// startClaudeCode は、一時の HOME と設定で Claude Code を起動し、入力欄が出るまで待つ。ユーザーの設定と記録には
// 触らない。
func startClaudeCode(t *testing.T, start claudeCodeStart) *session {
	t.Helper()
	server := httptest.NewServer(start.messages)
	home := t.TempDir()
	project := filepath.Join(home, "project")
	config := filepath.Join(home, configFolder)
	for _, directory := range []string{project, config} {
		if err := os.Mkdir(directory, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	writeConfig(t, filepath.Join(config, ".claude.json"), map[string]any{
		"hasCompletedOnboarding": true, "lastOnboardingVersion": "999.0.0", "theme": "dark",
		"customApiKeyResponses": map[string]any{"approved": []string{dummyAPIKey[len(dummyAPIKey)-approvedKeyLength:]}},
		"projects":              map[string]any{project: map[string]any{"hasTrustDialogAccepted": true}},
	})
	// 動きを減らすと、作業中の印が描き続けられず、画面が描き終わったかを見分けられる。ただし、返事は書き終わるまで
	// 画面に出なくなる（2.1.357 で確認）。返事を書いているあいだは印が無いので、そのときは減らさなくてよい。
	writeConfig(t, filepath.Join(config, "settings.json"), map[string]any{"tui": "fullscreen", "prefersReducedMotion": !start.streamsText})

	command := exec.Command("claude", start.arguments...)
	command.Dir = project
	// 呼び出し元の環境変数は渡さない。Claude Code の中や tmux の中で実行しても、動きが変わらないようにする。
	// ターミナルのタイトルは、"✳" の UTF-8 の2バイト目（0x9C）を ST と読むエミュレーターで画面に漏れるので、出させない。
	command.Env = []string{
		"HOME=" + home, "PATH=" + os.Getenv("PATH"), "LANG=C.UTF-8", "TERM=xterm-256color", "COLORTERM=truecolor",
		"CLAUDE_CONFIG_DIR=" + config, "ANTHROPIC_API_KEY=" + dummyAPIKey, "ANTHROPIC_BASE_URL=" + server.URL,
		"DISABLE_AUTOUPDATER=1", "DISABLE_TELEMETRY=1", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1",
		"CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1",
	}
	terminal, err := pty.StartWithSize(command, &pty.Winsize{Cols: uint16(start.size.columns), Rows: uint16(start.size.rows)})
	if err != nil {
		t.Fatalf("start claude: %v", err)
	}
	s := &session{t: t, terminal: terminal, screen: vt.NewSnapshotEmulator(start.size.columns, start.size.rows)}
	followed := make(chan struct{})
	go s.follow(followed)
	t.Cleanup(func() {
		// Claude Code が起動したプロセスも PTY を開いているので、残すと follow が読み終わらない。PTY で始めた
		// プロセスは、自分のプロセスグループの先頭である。
		_ = syscall.Kill(-command.Process.Pid, syscall.SIGKILL)
		_ = command.Wait()
		_ = terminal.Close()
		<-followed
		server.CloseClientConnections()
		server.Close()
	})
	s.waitFor("❯")
	return s
}

func writeConfig(t *testing.T, path string, contents any) {
	t.Helper()
	body, err := json.Marshal(contents)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, body, 0o600); err != nil {
		t.Fatal(err)
	}
}

func (s *session) follow(ended chan<- struct{}) {
	defer close(ended)
	output := make([]byte, 64<<10)
	for {
		count, err := s.terminal.Read(output)
		if err != nil {
			return
		}
		s.mutex.Lock()
		_, _ = s.screen.Write(output[:count])
		s.drawnAt = time.Now()
		s.mutex.Unlock()
	}
}

// text は、画面の行の文字である。行の末尾の空白は落とす。
func (s *session) text() string {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	var rows []string
	for _, cells := range s.screen.ShownCells() {
		rows = append(rows, strings.TrimRight(strings.Join(cells, ""), " "))
	}
	return strings.Join(rows, "\n") + "\n"
}

// styledText は、画面の行を、色と飾りのエスケープシーケンスごと書き出したものである。
func (s *session) styledText() string {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.screen.Render() + "\n"
}

func (s *session) settled() bool {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return time.Since(s.drawnAt) > settledScreen
}

// waitFor は、画面に text が出て、描き終わるまで待つ。狭い画面では折り返すので、空白の違いは見ない。
func (s *session) waitFor(text string) {
	s.t.Helper()
	shown := func() bool { return s.settled() && strings.Contains(withoutSpaces(s.text()), withoutSpaces(text)) }
	if !testwait.ReachedWithinEvery(screenLimit, screenPollInterval, shown) {
		s.t.Fatalf("claude never showed %q; its screen is:\n%s", text, s.text())
	}
}

func withoutSpaces(text string) string {
	return strings.Join(strings.Fields(text), "")
}

// press は、キーを1つ送り、画面に shows が出るまで待つ。待たずに続けて送ると、Claude Code は貼り付けた文と読む。
// 質問を出した直後のキーも、うっかり答えないように捨てる。
func (s *session) press(key, shows string) {
	s.t.Helper()
	if _, err := s.terminal.WriteString(key); err != nil {
		s.t.Fatal(err)
	}
	s.waitFor(shows)
}

// ask は、文を入力欄に打って送り、画面に shows が出るまで待つ。
func (s *session) ask(text, shows string) {
	s.t.Helper()
	s.press(text, text)
	s.press(enter, shows)
}
