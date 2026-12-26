package terminal

import (
	"time"

	"sshc/third_party/vt"
)

const (
	// adoptionRedrawDelay は、大きさを1行変えてから戻すまでの長さである。続けて変えると、SIGWINCH が1回にまとまり、
	// 大きさが同じままだと見て描き直さないプログラム（Node.js の TUI）がある。
	adoptionRedrawDelay = 200 * time.Millisecond
	// lostOutputSpan は、記録を書いてから強制終了までに、シェルが書いたかもしれない量の、余裕を見た上限である。
	// 記録は数秒おきに書く。
	lostOutputSpan = 1 << 36
	// positionsPerMillisecond は、出力の位置を時刻から決めるときの、1ミリ秒あたりの位置の数である。ブラウザは位置を
	// 数値（2^53 まで正確）で持つので、時刻に掛けても収まる値にする。
	positionsPerMillisecond = 1 << 10
)

// AdoptableShell は、前のエンジンから受け取ったシェルひとつ分である。
type AdoptableShell struct {
	Kept    KeptShell
	Process HandoverProcess
}

// Adopt は、前のエンジンのシェルを、Kept のセッションとして続ける。同じ ID で同じ位置から続くので、つなぎ
// 直した画面には、続きの出力だけが届く。数の上限では断らない。すでに動いているシェルである。
//
// Kept の Output が無ければ（前のエンジンが強制終了した）、画面は空から始め、動いているプログラムに描き直させる。
func (r *Registry) Adopt(shell AdoptableShell) *Session {
	kept, process := shell.Kept, shell.Process
	if kept.Title == "" {
		kept.Title = shellProgramName(process)
		kept.FallbackTitle, kept.TitleSource = kept.Title, TitleFallback
	}
	if kept.Started.IsZero() {
		kept.Started = r.now()
	}
	interrupted := kept.Output == nil
	if interrupted {
		start := positionAfterLostOutput(kept.Written, r.now())
		kept.Output = &KeptOutput{Start: start, Sizes: []SizeAt{{At: start, Size: kept.Size}}}
	}
	session := r.newSession(
		Spec{Kind: KindShell, ShellProfile: kept.ShellProfile, Title: kept.Title, Workspace: kept.Workspace},
		sessionStart{id: kept.ID, process: process, size: kept.Size, scrollback: r.limits().Scrollback},
	)
	session.restore(kept)
	if r.Keeper != nil {
		session.markKept(r.Keeper)
	}
	r.mutex.Lock()
	r.sessions = append(r.sessions, session)
	r.mutex.Unlock()
	session.reportEvent(SessionEvent{Kind: SessionAdopted})
	if !kept.EndsLog {
		// 前のエンジンのファイルには書き足さない。名前には開き直した時刻が入る。
		session.openLog(r.OpenLog, r.now())
		session.continueLog()
	}
	session.startPump(r.now)
	if interrupted {
		session.redraw()
	}
	return session
}

// positionAfterLostOutput は、強制終了したエンジンが書いたどの出力よりも後ろの位置を返す。画面は、受け取った出力の
// 位置からつなぎ直す。それより前から始めると、画面の位置が先にあるとして断り続けてしまう。記録（written）を
// 読めないこともあるので、時刻から決めた位置を下回らせない。
func positionAfterLostOutput(written uint64, now time.Time) uint64 {
	return max(written+lostOutputSpan, uint64(now.UnixMilli())*positionsPerMillisecond)
}

// shellProgramName は、シェルの実行ファイルの名前（bash）である。分からなければ shell。
func shellProgramName(process Process) string {
	if shell, ok := process.(ForegroundReporter); ok {
		if program, known := shell.ForegroundProgram(); known && program.Shell != "" {
			return program.Shell
		}
	}
	return string(KindShell)
}

// restore は、まだ誰にも渡していないセッションに、前のエンジンでの様子を入れる。
func (s *Session) restore(kept KeptShell) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	s.fallbackTitle, s.titleSource, s.titlePinned = kept.FallbackTitle, kept.TitleSource, kept.TitlePinned
	s.started = kept.Started
	s.workingDirectory = kept.WorkingDirectory
	s.notificationVersion, s.lastNotification = kept.NotificationVersion, kept.LastNotification
	s.shell = kept.Reports.reports()
	s.programStatus = programStatusRecords{byID: kept.ProgramStatus, updates: kept.ProgramStatusUpdates}
	s.resumeProgram, s.resumeDirectory = kept.Resume.Program, kept.Resume.Directory
	s.resumeLaunch, s.resumeStartsInDirectory = kept.Resume.Launch, kept.Resume.StartsInDirectory
	s.generation++
	s.state = StateConnected
	s.applicationCursorKeys = kept.Output.ApplicationCursorKeys
	s.restoreOutputLocked(*kept.Output)
	s.restoreFollowedScreenLocked(kept.Output.FollowedScreen)
	s.reportBlockedProgramLocked()
	s.requestProgramLaunchLocked()
}

func (s *Session) restoreOutputLocked(output KeptOutput) {
	s.buffer = newRingAt(s.buffer.Capacity(), output.Start)
	s.screen = restoredScreenCheckpoint(output, s.size)
	s.screen.keepUp(s.buffer, output.Data)
	_, _ = s.buffer.Write(output.Data)
	s.screen.settle(s.buffer)
}

// restoreFollowedScreenLocked は、前のエンジンが追っていた代替画面を、続けて追う。追っていた画面が無ければ、画面から
// 読んだ問いの記録も捨てる。消す人がいなくなるためである。
func (s *Session) restoreFollowedScreenLocked(screen []byte) {
	defer s.stopFollowingScreenIfPanicked()
	if len(screen) > 0 {
		emulator := vt.NewSnapshotEmulator(int(s.size.Cols), int(s.size.Rows))
		_, _ = emulator.Write(screen)
		if emulator.AltScreenShown() {
			s.screenPrompt.emulator = emulator
			return
		}
	}
	s.programStatus.clear(screenPromptRecordID)
}

// redraw は、大きさを1行変えて戻し、動いているプログラムに画面を描き直させる。
func (s *Session) redraw() {
	s.mutex.Lock()
	process, size := s.process, s.size
	s.mutex.Unlock()
	if size.Rows < 2 || process.Resize(Size{Cols: size.Cols, Rows: size.Rows - 1}) != nil {
		return
	}
	time.AfterFunc(adoptionRedrawDelay, func() {
		s.mutex.Lock()
		process, size := s.process, s.size
		s.mutex.Unlock()
		if process != nil {
			_ = process.Resize(size)
		}
	})
}
