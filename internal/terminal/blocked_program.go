package terminal

// ユーザーを待っているプログラム（OSC 7501 の state=blocked）は、ユーザーが sshc を見ていないときにも、ユーザーを
// 必要とする。Android は、通知をここ（エンジン）から出す。アプリが背後にあるあいだ、ページの JavaScript は
// 止められることがあるが、エンジンのフォアグラウンドサービスは出力を読み続ける。

// BlockedProgramChange は、セッションのプログラムがユーザーを待ち始めたか、待ち終えたことを表す。セッション
// 全体について伝える。同じセッションの2つめの記録が blocked になっても知らせず、blocked のプログラムが
// もう一度報告しても知らせない。見るのは親の記録だけで（mainSummary）、サブエージェントのような子の記録が
// 待っても知らせない。ミュートしたセッションは待っていないものとして伝えるので、出ている通知も取り下がる。
type BlockedProgramChange struct {
	SessionID string
	// SessionAlias は、セッションが動いている接続である。ローカルのシェルでは ""。
	SessionAlias string
	// SessionTitle は、セッションの一覧に出る形の、セッションの名前である。
	SessionTitle string
	// Status は、セッションの一覧に出す記録である。待っているものが無くなったら nil。
	Status *ProgramStatus
}

// reportBlockedProgramLocked は、最後に知らせてから変わったことを programBlocked に伝える。再接続が記録を
// 捨てるときには呼ばない。プログラムは（たとえば tmux の下で）まだ待っているかもしれないので、そう伝える
// 通知は、新しい process が別のことを報告するまで残す。
func (s *Session) reportBlockedProgramLocked() {
	if s.programBlocked == nil {
		return
	}
	status := s.programStatus.mainSummary()
	if s.exited != nil || s.muted || status == nil || status.State != ProgramStatusBlocked {
		status = nil
	}
	blocked := status != nil
	if blocked == s.blockedReported {
		return
	}
	s.blockedReported = blocked
	s.programBlocked(BlockedProgramChange{SessionID: s.id, SessionAlias: s.alias, SessionTitle: s.title, Status: status})
}
