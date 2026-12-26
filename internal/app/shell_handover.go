package app

import (
	"context"
	"time"

	"sshc/internal/terminal"
	"sshc/internal/terminalrestore"
	"sshc/internal/terminalworkspace"
)

// ShellHandover は、ローカルのシェルを、終わらせずに次のエンジンへ渡す窓口である（internal/shellhandover）。
type ShellHandover interface {
	terminal.ShellKeeper
	// Adoptable は、前のエンジンのシェルを返す。1度だけ呼ぶ。
	Adoptable() []terminal.AdoptableShell
	// Record は、次のエンジンが読むセッションの様子を書き直す。
	Record(shells []terminal.KeptShell) error
	// IsRestarting は、このエンジンが起動し直されるために止まるところかを返す。
	IsRestarting() bool
	// EndLeftovers は、エンジンと一緒に終わるはずだったプロセスを止める。
	EndLeftovers()
}

// shellHandoverLimit は、シェルを手放すのを待つ上限である。読み込みを止めるだけなので、ふつうは数ミリ秒で終わる。
// 停止の期限（DefaultShutdownTimeout）より短くして、手放せなかったシェルを、期限の前に終わらせ始める。
const shellHandoverLimit = 2 * time.Second

// continueFromPreviousEngine は、前のエンジンのシェルを引き継ぎ、残った開き直しの申し出をログに書く。
func (r *runtime) continueFromPreviousEngine(dependencies Dependencies) {
	r.adoptShells(dependencies)
	logRestoreOffer(dependencies.Logger, r.restore)
}

// adoptShells は、前のエンジンのシェルを引き継ぐ。引き継いだセッションは、開き直しの申し出から除く。
func (r *runtime) adoptShells(dependencies Dependencies) {
	if dependencies.ShellHandover == nil {
		return
	}
	adopted := 0
	for _, shell := range dependencies.ShellHandover.Adoptable() {
		if exists, err := r.workspaces.Exists(shell.Kept.Workspace); err != nil || !exists {
			shell.Kept.Workspace = terminalworkspace.DefaultID
		}
		r.terminals.Adopt(shell)
		adopted++
	}
	if adopted > 0 {
		r.restore.ContinueWithoutReopening(terminalrestore.FromReopenings(r.terminals.Reopenings()))
	}
	// 前のエンジンが書いた出力のメモリを、ここで返す。
	r.recordKeptShells(dependencies)
}

// recordKeptShells は、エンジンが強制終了しても続けられるよう、シェルのセッションの様子を書いておく。
func (r *runtime) recordKeptShells(dependencies Dependencies) {
	if dependencies.ShellHandover == nil {
		return
	}
	if err := dependencies.ShellHandover.Record(r.terminals.KeptShells()); err != nil && dependencies.Logger != nil {
		dependencies.Logger.Warn("could not record the terminals that outlive the engine", "error", err)
	}
}

// handOverShells は、起動し直すために止まるエンジンのシェルを、次のエンジンへ渡す。渡したものの記録を書けなければ、
// 次のエンジンは、強制終了のあとと同じように続ける。
func (r runtime) handOverShells(dependencies Dependencies) {
	ctx, cancel := context.WithTimeout(context.Background(), shellHandoverLimit)
	defer cancel()
	if err := dependencies.ShellHandover.Record(r.terminals.HandOver(ctx)); err != nil && dependencies.Logger != nil {
		dependencies.Logger.Warn("could not record the output of the terminals handed over", "error", err)
	}
}

// handsShellsOver は、止まり始めたエンジンが、シェルを次のエンジンへ渡すかを返す。signalled は、シグナルで止まったかで
// ある。CLI と画面が止めるよう頼んだときは、起動し直す途中ではない。
func handsShellsOver(handover ShellHandover, signalled bool) bool {
	return signalled && handover != nil && handover.IsRestarting()
}
