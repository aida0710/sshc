package terminal

import (
	"context"
	"crypto/rand"
	"slices"
	"strconv"
	"sync"
)

// WaitingPrograms は、ユーザーを待っているプログラムを、ある時点ですべて並べたものである。
type WaitingPrograms struct {
	// Revision は、待ちが始まるか終わるたびに変わる印である。前に受け取ったものと比べるためだけに使う。
	Revision string
	// Programs は、待ち始めた順に並ぶ。どれも Status を持つ。
	Programs []BlockedProgramChange
}

// waitingPrograms は、セッションが知らせた待ち（BlockedProgramChange）のうち、終わっていないものを持つ。ほかの
// マシンのエンジン（スマートフォンの sshc）が、変わるのを待って読む。
type waitingPrograms struct {
	mutex    sync.Mutex
	programs []BlockedProgramChange
	// run は、数え始めるたびに変わる乱数である。Revision に入れて、起動し直したエンジンの同じ回数と取り違えないように
	// する。時刻は、時計の刻みが粗い Windows では、続けて起動した2つのエンジンで同じになるので使わない。
	run     string
	changes uint64
	// changed は、次に変わったときに閉じる。
	changed chan struct{}
}

// note は、セッションの待ちが始まったか終わったことを記録し、待っている側を起こす。
func (w *waitingPrograms) note(change BlockedProgramChange) {
	w.mutex.Lock()
	defer w.mutex.Unlock()
	w.startCounting()
	w.programs = slices.DeleteFunc(w.programs, func(program BlockedProgramChange) bool { return program.SessionID == change.SessionID })
	if change.Status != nil {
		w.programs = append(w.programs, change)
	}
	w.wakeLocked()
}

// listingChanged は、待っているプログラムのあるセッションを、ユーザーが閉じて一覧から外したか、一覧に戻したことを、
// 待っている側に伝える。
func (w *waitingPrograms) listingChanged(sessionID string) {
	w.mutex.Lock()
	defer w.mutex.Unlock()
	if slices.ContainsFunc(w.programs, func(program BlockedProgramChange) bool { return program.SessionID == sessionID }) {
		w.wakeLocked()
	}
}

func (w *waitingPrograms) wakeLocked() {
	w.changes++
	close(w.changed)
	w.changed = make(chan struct{})
}

// current は、今の待ちと、次に変わったときに閉じるチャネルを返す。
func (w *waitingPrograms) current() (WaitingPrograms, <-chan struct{}) {
	w.mutex.Lock()
	defer w.mutex.Unlock()
	w.startCounting()
	revision := w.run + "-" + strconv.FormatUint(w.changes, 36)
	return WaitingPrograms{Revision: revision, Programs: slices.Clone(w.programs)}, w.changed
}

func (w *waitingPrograms) startCounting() {
	if w.changed == nil {
		w.run = rand.Text()
		w.changed = make(chan struct{})
	}
}

// noteBlockedProgram は、セッションの reportBlockedProgramLocked が呼ぶ。セッションの mutex の中で走る。
func (r *Registry) noteBlockedProgram(change BlockedProgramChange) {
	r.waitingPrograms.note(change)
	if r.ProgramBlocked != nil {
		r.ProgramBlocked(change)
	}
}

// WaitingProgramsAfter は、ユーザーを待っているプログラムを返す。今の Revision が after と同じなら、変わるか ctx が
// 終わるまで待つ。after が空なら待たない。ユーザーが閉じて、取り消せるあいだ持っているセッションは含めない。
func (r *Registry) WaitingProgramsAfter(ctx context.Context, after string) WaitingPrograms {
	for {
		waiting, changed := r.waitingPrograms.current()
		if waiting.Revision != after {
			return r.withoutHeld(waiting)
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return r.withoutHeld(waiting)
		}
	}
}

func (r *Registry) withoutHeld(waiting WaitingPrograms) WaitingPrograms {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	for session := range r.held {
		waiting.Programs = slices.DeleteFunc(waiting.Programs, func(program BlockedProgramChange) bool { return program.SessionID == session.id })
	}
	return waiting
}
