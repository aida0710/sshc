package terminal

import (
	"context"

	"sshc/internal/claudecode"
)

// ForegroundClaudeCode は、シェルが前面で動かしている Claude Code の、会話の記録と、チャットから送る画像を置く
// フォルダを返す。前面に Claude Code がいないとき、つながっていないとき、Process が答えられないときは
// claudecode.ErrNoTranscript を返す。
func (s *Session) ForegroundClaudeCode(ctx context.Context) (claudecode.Foreground, error) {
	process, connected := s.connectedProcess()
	if !connected {
		return claudecode.Foreground{}, claudecode.ErrNoTranscript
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
