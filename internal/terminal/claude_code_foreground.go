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

// ClaudeCodeImageFolderFinder は、シェルが前面で動かしている Claude Code に渡す画像の置き場所を、自分で探す Process が
// 満たす。SSH のセッションは、接続先のフォルダを答える。
type ClaudeCodeImageFolderFinder interface {
	ClaudeCodeAttachedImages(ctx context.Context) (claudecode.AttachedImageFolder, error)
}

// ForegroundClaudeCode は、シェルが前面で動かしている Claude Code の、会話の記録を返す。前面に Claude Code が
// いないとき、つながっていないとき、Process が答えられないときは claudecode.ErrNoTranscript を返す。
func (s *Session) ForegroundClaudeCode(ctx context.Context) (claudecode.Foreground, error) {
	process, connected := s.connectedProcess()
	if !connected {
		return claudecode.Foreground{}, claudecode.ErrNoTranscript
	}
	if finder, ok := process.(ClaudeCodeFinder); ok {
		return finder.ForegroundClaudeCode(ctx)
	}
	candidates, running := foregroundCandidates(process)
	if !running {
		return claudecode.Foreground{}, claudecode.ErrNoTranscript
	}
	return claudecode.LocalForeground(candidates)
}

// ClaudeCodeAttachedImages は、シェルが前面で Claude Code を動かしていれば、渡す画像を置く、その Claude Code と同じ
// マシンのフォルダを返す。まだ1度も発言していない Claude Code でも返す。前面に Claude Code がいないとき、
// つながっていないとき、Process が答えられないときは claudecode.ErrNoClaudeCode を返す。
func (s *Session) ClaudeCodeAttachedImages(ctx context.Context) (claudecode.AttachedImageFolder, error) {
	process, connected := s.connectedProcess()
	if !connected {
		return claudecode.AttachedImageFolder{}, claudecode.ErrNoClaudeCode
	}
	if finder, ok := process.(ClaudeCodeImageFolderFinder); ok {
		return finder.ClaudeCodeAttachedImages(ctx)
	}
	candidates, running := foregroundCandidates(process)
	if !running {
		return claudecode.AttachedImageFolder{}, claudecode.ErrNoClaudeCode
	}
	return claudecode.LocalAttachedImages(candidates)
}

// foregroundCandidates は、このマシンのシェル process の、前面のプロセスグループのプロセスを返す。Process が
// 答えられないときと、シェルが動いていないときは false を返す。
func foregroundCandidates(process Process) ([]claudecode.RunningProcess, bool) {
	reporter, ok := process.(ForegroundGroupReporter)
	if !ok {
		return nil, false
	}
	processes, running := reporter.ForegroundProcesses()
	if !running {
		return nil, false
	}
	candidates := make([]claudecode.RunningProcess, 0, len(processes))
	for _, process := range processes {
		candidates = append(candidates, claudecode.RunningProcess{ID: process.ID, StartMark: process.StartMark})
	}
	return candidates, true
}
