package terminal

import (
	"cmp"
	"errors"
	"slices"
	"time"
)

// 閉じたセッションを取り消せる長さ。0 は取り消さない（すぐ止める）ことを表す。
const (
	// DefaultUndoCloseTime は、設定が無いときの長さである。押し間違えに気づいて戻すには足り、止めたつもりの
	// プログラムを長くは動かし続けない長さにした。
	DefaultUndoCloseTime = 30 * time.Second
	// MinUndoCloseTime は、オフのほかに選べるいちばん短い長さである。知らせを読んで押すまでの時間より短くしない。
	MinUndoCloseTime = 10 * time.Second
	// MaxUndoCloseTime は、いちばん長い長さである。閉じたセッションのプロセスをこれより長く裏で動かさない。
	MaxUndoCloseTime = 5 * time.Minute
)

// ErrNothingToUndo は、取り消せる閉じたセッションがその ID に無いこと（時間が過ぎて止めた、もう戻した、
// そもそも閉じていない）を報告する。
var ErrNothingToUndo = errors.New("no closed terminal session to bring back")

// NormaliseUndoCloseTime は、設定の長さを使える値にする。0 はオフのまま、範囲の外は近い端にそろえる。
func NormaliseUndoCloseTime(length time.Duration) time.Duration {
	if length <= 0 {
		return 0
	}
	return min(max(length, MinUndoCloseTime), MaxUndoCloseTime)
}

// heldClose は、ユーザーが閉じたが、取り消せるあいだプロセスを止めずに持っているセッションの記録である。
// 閉じるたびに作り直すので、閉じて戻してもう一度閉じたとき、前の期限は今の記録を止めない。
type heldClose struct {
	closedAt time.Time
	until    time.Time
	// stopTimer は、期限の呼び出しを取りやめる。もう呼び出しが始まっていれば false を返す。
	stopTimer func() bool
	// expiring は、期限が来て止めている途中であることを表す。止め終わるまで一覧からは隠したままにし、
	// もう戻させない。
	expiring bool
}

// ClosedView は、取り消せる閉じたセッションの写しである。
type ClosedView struct {
	ID    string
	Title string
	// Remaining は、取り消せる残りの長さである。
	Remaining time.Duration
}

// undoCloseTime は、閉じたセッションを持っておく長さである。
func (r *Registry) undoCloseTime() time.Duration {
	if r.UndoCloseTime == nil {
		return DefaultUndoCloseTime
	}
	return NormaliseUndoCloseTime(r.UndoCloseTime())
}

func (r *Registry) afterFunc(wait time.Duration, fire func()) func() bool {
	if r.AfterFunc != nil {
		return r.AfterFunc(wait, fire)
	}
	return time.AfterFunc(wait, fire).Stop
}

// CloseWithUndo は、ユーザーが閉じたセッションを一覧から外す。プロセスは止めず、設定の長さのあいだ持って
// おき、UndoClose で同じ ID・スクロールバック・一覧の位置のまま戻せるようにする。長さが過ぎたら止める。
// 設定がオフなら Close と同じくすぐ止める。画面の入出力のつながりは、ほかの閉じ方と同じくすぐ切る。
func (r *Registry) CloseWithUndo(id string) error {
	length := r.undoCloseTime()
	if length == 0 {
		return r.Close(id)
	}
	r.mutex.Lock()
	if r.closing {
		r.mutex.Unlock()
		return ErrShuttingDown
	}
	index := r.indexOf(id)
	if index < 0 {
		r.mutex.Unlock()
		return ErrNotFound
	}
	session := r.sessions[index]
	now := r.now()
	held := &heldClose{closedAt: now, until: now.Add(length)}
	held.stopTimer = r.afterFunc(length, func() { r.expireHeld(session, held) })
	if r.held == nil {
		r.held = map[*Session]*heldClose{}
	}
	r.held[session] = held
	r.mutex.Unlock()
	r.waitingPrograms.listingChanged(id)
	session.closeStreams()
	return nil
}

// expireHeld は、閉じて持っていたセッションの期限が来たときに、まだ held の記録のまま持っていれば止める。
// 取り消しと期限は、一覧のロックの中で先に記録を取ったほうが勝つ。エンジンが止まり始めていれば、止める処理に
// 任せる。
func (r *Registry) expireHeld(session *Session, held *heldClose) {
	r.mutex.Lock()
	if r.closing || r.held[session] != held || held.expiring {
		r.mutex.Unlock()
		return
	}
	held.expiring = true
	r.mutex.Unlock()
	if err := r.stop(session); err != nil {
		// 止められなかったときは、Close と同じく一覧に見せて、ユーザーがもう一度閉じられるようにする。
		r.mutex.Lock()
		delete(r.held, session)
		r.mutex.Unlock()
		r.waitingPrograms.listingChanged(session.id)
	}
}

// UndoClose は、閉じて持っているセッションを一覧の元の位置に戻す。上限まで開いているときは、生きている
// セッションを戻すと上限を超えるので ErrSessionLimit を返し、持ったままにする。
func (r *Registry) UndoClose(id string) error {
	limit := r.limits().MaxSessions
	r.mutex.Lock()
	defer r.mutex.Unlock()
	if r.closing {
		return ErrShuttingDown
	}
	index := slices.IndexFunc(r.sessions, func(session *Session) bool { return session.id == id && r.held[session] != nil })
	if index < 0 {
		return ErrNothingToUndo
	}
	session := r.sessions[index]
	held := r.held[session]
	if held.expiring {
		return ErrNothingToUndo
	}
	if session.Live() && r.liveCount() >= limit {
		return ErrSessionLimit
	}
	// 期限の呼び出しが始まっていても、held を外したのでそれは何もしない。
	held.stopTimer()
	delete(r.held, session)
	r.waitingPrograms.listingChanged(id)
	return nil
}

// ClosedSessions は、取り消せる閉じたセッションを、新しく閉じた順に返す。
func (r *Registry) ClosedSessions() []ClosedView {
	type closed struct {
		session *Session
		held    heldClose
	}
	r.mutex.Lock()
	now := r.now()
	entries := make([]closed, 0, len(r.held))
	for session, held := range r.held {
		if !held.expiring {
			entries = append(entries, closed{session: session, held: *held})
		}
	}
	r.mutex.Unlock()
	// 同じ時刻に閉じたものは ID の順にして、答えるたびに並びが変わらないようにする。
	slices.SortFunc(entries, func(left, right closed) int {
		return cmp.Or(right.held.closedAt.Compare(left.held.closedAt), cmp.Compare(left.session.id, right.session.id))
	})
	views := make([]ClosedView, 0, len(entries))
	for _, entry := range entries {
		views = append(views, ClosedView{
			ID: entry.session.id, Title: entry.session.View().Title, Remaining: max(entry.held.until.Sub(now), 0),
		})
	}
	return views
}

// stopHeldTimersLocked は、エンジンが止まるときに期限の呼び出しを取りやめる。持っているセッションは一覧に
// 残っているので、ほかのセッションと一緒に止まり、Wait もそれを待つ。呼び出し側が r.mutex を持つ。
func (r *Registry) stopHeldTimersLocked() {
	for _, held := range r.held {
		held.stopTimer()
	}
}
