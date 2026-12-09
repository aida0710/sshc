package sshdconformance_test

import (
	"context"
	"fmt"
	"io"
	"strconv"
	"testing"
	"time"

	"sshc/internal/claudecode"
	"sshc/internal/sshclient"
	"sshc/internal/terminal"
)

// claudeCodeFinder は、対話のシェルの前面の Claude Code を探せる Process である（sshclient.Session）。
type claudeCodeFinder interface {
	ForegroundClaudeCode(ctx context.Context) (claudecode.Foreground, error)
}

// fakeConversation は、偽の Claude Code が続けている会話の番号である。形だけが UUID であればよい。
const fakeConversation = "0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e"

// 接続先の道具（統合テストの sshd は Alpine で、grep などは BusyBox）で、対話のシェルの前面で動く Claude Code を
// 見つけられることを確かめる。設定のフォルダは前面のプロセスの環境変数（HOME）から決めるので、環境変数を読めないと
// 見つからない。
func TestClaudeCodeInFrontOfTheShellIsFoundOnRealOpenSSH(t *testing.T) {
	remote := integrationServer(t)
	dialer := remote.keyDialer(t, nil)
	process, err := dialer.Open(t.Context(), remote.keyTarget(), terminal.Size{Cols: 160, Rows: 24})
	if err != nil {
		t.Fatalf("opening a session: %v", err)
	}
	t.Cleanup(func() { _ = process.Close() })
	readUntil(t, process, "$ ")

	// 偽の Claude Code は、ふだんのホームとは別の HOME で動かす。接続先のユーザーの ~/.claude に触れない。
	home := "/tmp/sshc-conformance-" + strconv.FormatInt(time.Now().UnixNano(), 36)
	t.Cleanup(func() {
		_, _ = dialer.Run(context.Background(), remote.keyTarget(), sshclient.Command{Line: "rm -rf " + home})
	})
	// 自分の番号で会話の番号の記録を書き、会話の記録を置いてから、同じ番号のまま前面で待つ。$((40+2)) は、
	// ターミナルが返す入力の行ではなく、実行した結果を待つためである。
	command := fmt.Sprintf(`mkdir -p %[1]s/.claude/sessions %[1]s/.claude/projects/pelican && : > %[1]s/.claude/projects/pelican/%[2]s.jsonl && `+
		`HOME=%[1]s sh -c 'echo "{\"pid\":$$,\"sessionId\":\"%[2]s\"}" > "$HOME/.claude/sessions/$$.json"; echo fake-claude-$((40+2)); exec sleep 600'`+"\n",
		home, fakeConversation)
	if _, err := io.WriteString(process, command); err != nil {
		t.Fatalf("starting the fake Claude Code: %v", err)
	}
	readUntil(t, process, "fake-claude-42")

	finder, ok := process.(claudeCodeFinder)
	if !ok {
		t.Fatalf("%T cannot look for Claude Code", process)
	}
	if _, err := finder.ForegroundClaudeCode(t.Context()); err != nil {
		t.Fatalf("Claude Code in front of the shell was not found: %v", err)
	}
}
