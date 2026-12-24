package terminal

// Reopening は、セッションを開き直すのに要るものである。同じ接続かローカルのシェルプロファイルを、同じ
// ワークスペースで、最後に作業していた場所から始める。
type Reopening struct {
	Kind         Kind
	Alias        string
	ShellProfile string
	Workspace    string
	// PinnedTitle は、ユーザーがセッションに付けた名前である。付けていなければ ""。
	PinnedTitle string
	// WorkingDirectory は、セッションが1度も報告しなかったとき "" である。
	WorkingDirectory string
	// HomeDirectory は、SSH のセッションの接続先のホームフォルダである。開き直しの確認で WorkingDirectory を ~ で
	// 始めて出すのに使う。確認はエンジンが止まったあとに出すので、そのとき接続先には聞けない。分からなければ ""、
	// ローカルのシェルはこのマシンのユーザーのホームを使うので ""。
	HomeDirectory string
	// TmuxSession は、接続が tmux で開くときに使う、tmux のセッションの名前である。SSH のセッションにはどれも入る。
	TmuxSession string
	// ResumeProgram は、新しいシェルで起動し直せるプログラムの、OSC 7501 の名前である。無ければ ""。
	ResumeProgram string
	// ResumeLaunch は、ResumeProgram を同じ会話で起動し直すのに要るものである。分からなければ空。
	ResumeLaunch ProgramLaunch
	// Size は、このセッションのターミナルの最後の大きさである。
	Size Size
}

// Reopening は、開き直すために、このセッションを書き表す。
func (s *Session) Reopening() Reopening {
	directory := s.WorkingDirectory()
	home := ""
	if s.kind == KindSSH {
		home = s.homeDirectory()
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	program, launch := s.programToResumeLocked()
	reopening := Reopening{
		Kind: s.kind, Alias: s.alias, ShellProfile: s.shellProfile,
		Workspace: s.workspace, WorkingDirectory: directory, HomeDirectory: home,
		TmuxSession: s.tmuxSession, ResumeProgram: program, ResumeLaunch: launch, Size: s.size,
	}
	if s.titlePinned {
		reopening.PinnedTitle = s.title
	}
	return reopening
}

// Reopenings は、まだ使っているセッションを、一覧の順に書き表す。ユーザーが閉じたセッションと、プログラムが
// 終わったセッションは含めない。接続を失った SSH のセッションは、再接続を待っていても、あきらめていても、
// まだ使っているものとする。ユーザーが手で再接続するために残したものである。
func (r *Registry) Reopenings() []Reopening {
	sessions := r.listedSessions()
	reopenings := make([]Reopening, 0, len(sessions))
	for _, session := range sessions {
		if !session.inUse() {
			continue
		}
		reopenings = append(reopenings, session.Reopening())
	}
	return reopenings
}

func (s *Session) inUse() bool {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.discarded {
		return false
	}
	if s.exited == nil {
		return true
	}
	switch s.problem {
	case ProblemReconnectFailed, ProblemReconnectStopped, ProblemReconnectExhausted:
		return true
	}
	return false
}
