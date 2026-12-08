package terminal

import (
	"context"
	"time"
)

// 前面のプログラム（Claude Code）を、エンジンが止まったあとに同じ会話で起動し直せるよう、エンジンは、そのプログラムが
// 状態を報告してくる（OSC 7501）あいだ、会話の番号と起動のフラグを探して持っておく。記録を書くとき（動いているあいだの
// 書き直しと止まるとき）は、持っているものを書くだけで、探さない。SSH のセッションでは探すのに接続先との往復が
// 要り、止まる処理を待たせないためである。

const (
	// programLaunchLookupInterval は、探したあと、次に探すまでに空ける長さである。プログラムは発言のたびに状態を
	// 報告するので、報告ごとに探すと、SSH のセッションでは接続先との往復が続く。/resume や /clear で会話が替わって
	// から、記録がそれに追いつくまでの遅れは、この長さまでである。
	programLaunchLookupInterval = 15 * time.Second
	// programLaunchLookupLimit は、1回の探索を待つ上限である。接続先で Claude Code を特定するスクリプトの上限
	// （sshclient の foregroundProbeLimit、10秒）に、SFTP の往復の分を足した。
	programLaunchLookupLimit = 15 * time.Second
)

// programLaunchLookup は、今のシェルの前面で走っているプログラムの launch と、それを探す仕事の状態である。
// Session.mutex が守る。
type programLaunchLookup struct {
	// program と launch は、最後に探して見つけたものである。見つからなければ空。
	program string
	launch  ProgramLaunch
	// forgotten は、forget を呼んだ回数である。探しているあいだにプログラムが終わったら、探し始める前の様子で
	// 見つけたものを覚え直さない。
	forgotten uint64
	// looking は、探す goroutine が動いているかである（探したあと programLaunchLookupInterval のあいだも含む）。
	// again は、そのあいだに次の報告が届いたかである。
	looking, again bool
}

// launchOf は、program の launch を持っていればそれを、無ければ空を返す。
func (l *programLaunchLookup) launchOf(program string) ProgramLaunch {
	if l.program != program {
		return ProgramLaunch{}
	}
	return l.launch
}

// forget は、見つけたものを捨てる。プログラムが終わったか、シェルが替わった。
func (l *programLaunchLookup) forget() {
	l.program, l.launch = "", ProgramLaunch{}
	l.forgotten++
}

// requestProgramLaunchLocked は、起動し直せるプログラムが状態を報告してきたら、その launch を探す。探している
// あいだと、探してから programLaunchLookupInterval のあいだに届いた報告は、その後の1回の探索にまとめる。
func (s *Session) requestProgramLaunchLocked() {
	if s.programStatus.resumableApp() == "" {
		return
	}
	if s.launchLookup.looking {
		s.launchLookup.again = true
		return
	}
	s.launchLookup.looking = true
	go s.lookUpProgramLaunches()
}

// lookUpProgramLaunches は、前面のプログラムの launch を探し、programLaunchLookupInterval だけ待つ。そのあいだに
// 報告が届いていれば、もう一度探す。セッションが終わったら止まる。
func (s *Session) lookUpProgramLaunches() {
	for {
		s.lookUpProgramLaunch()
		wait := time.NewTimer(programLaunchLookupInterval)
		select {
		case <-s.done:
			wait.Stop()
			return
		case <-wait.C:
		}
		s.mutex.Lock()
		if !s.launchLookup.again {
			s.launchLookup.looking = false
			s.mutex.Unlock()
			return
		}
		s.launchLookup.again = false
		s.mutex.Unlock()
	}
}

// lookUpProgramLaunch は、前面のプログラムの launch を1度探して覚える。探しているあいだにシェルが替わったか、
// プログラムが終わったら、見つけたものは古いので捨てる。
func (s *Session) lookUpProgramLaunch() {
	s.mutex.Lock()
	app, generation, forgotten := s.programStatus.resumableApp(), s.generation, s.launchLookup.forgotten
	s.mutex.Unlock()
	program, resumable := resumablePrograms[app]
	if !resumable {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), programLaunchLookupLimit)
	defer cancel()
	// 終わったセッションの接続先へ、探す往復を続けない。
	go func() {
		select {
		case <-s.done:
			cancel()
		case <-ctx.Done():
		}
	}()
	launch, err := program.find(ctx, s)
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.generation != generation || s.launchLookup.forgotten != forgotten {
		return
	}
	if err != nil {
		s.launchLookup.forget()
		return
	}
	s.launchLookup.program, s.launchLookup.launch = app, launch
}
