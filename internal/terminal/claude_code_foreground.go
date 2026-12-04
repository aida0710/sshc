package terminal

import (
	"context"

	"sshc/internal/claudecode"
)

// ClaudeCodeFinder は、シェルが前面で動かしている Claude Code を、自分で探す Process が満たす。SSH のセッションは、
// 接続先の Claude Code を探す。
type ClaudeCodeFinder interface {
	ForegroundClaudeCode(ctx context.Context) (claudecode.Foreground, error)
}

// ForegroundClaudeCode は、シェルが前面で動かしている Claude Code の、会話の記録と、チャットから送る画像を置く
// フォルダを返す。前面に Claude Code がいないとき、つながっていないとき、Process が答えられないときは
// claudecode.ErrNoTranscript を返す。
func (s *Session) ForegroundClaudeCode(ctx context.Context) (claudecode.Foreground, error) {
	process, connected := s.connectedProcess()
	if !connected {
		return claudecode.Foreground{}, claudecode.ErrNoTranscript
	}
	if finder, ok := process.(ClaudeCodeFinder); ok {
		return finder.ForegroundClaudeCode(ctx)
	}
	reporter, ok := process.(ForegroundGroupReporter)
	if !ok {
		return claudecode.Foreground{}, claudecode.ErrNoTranscript
	}
	processes, running := reporter.ForegroundProcesses()
	if !running {
		return claudecode.Foreground{}, claudecode.ErrNoTranscript
	}
	candidates := make([]claudecode.RunningProcess, 0, len(processes))
	for _, process := range processes {
		candidates = append(candidates, claudecode.RunningProcess{ID: process.ID, StartMark: process.StartMark})
	}
	return claudecode.LocalForeground(candidates)
}
