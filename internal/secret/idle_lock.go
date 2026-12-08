package secret

import (
	"context"
	"time"
)

// LockWhenIdle は、自動ロックの期限が来た時点で Vault をロックし、ctx が終わるまで続ける。
//
// open は、期限を過ぎていても、次に誰かが Vault を尋ねるまでロックしない。画面を開いていなければ
// 誰も尋ねないので、これが無いと、ロックで手放すもの（同期先の認証情報、開いているターミナルの
// 入出力）が期限のあとも残る。
func (s *Service) LockWhenIdle(ctx context.Context) {
	for ctx.Err() == nil {
		s.waitForIdleDeadline(ctx)
	}
}

// waitForIdleDeadline は、期限か、期限が早まりうる変化か、ctx の終わりまで待つ。期限は、Vault を
// 使うたびに先へ延びる。延びたぶんは、待ち終えてから untilIdleLock が数え直す。
func (s *Service) waitForIdleDeadline(ctx context.Context) {
	remaining, armed := s.untilIdleLock()
	var due <-chan time.Time
	if armed {
		timer := time.NewTimer(remaining)
		defer timer.Stop()
		due = timer.C
	}
	select {
	case <-ctx.Done():
	case <-s.idleDeadlineMoved:
	case <-due:
	}
}

// untilIdleLock は、期限を過ぎていればロックし、開いたままなら期限までの時間を返す。期限が無い
// （ロック中、パスワードなし、自動ロックなし）ときは armed が false である。
func (s *Service) untilIdleLock() (remaining time.Duration, armed bool) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.open() == nil || s.passwordless || s.idle <= 0 {
		return 0, false
	}
	return s.idle - s.now().Sub(s.used), true
}

// idleDeadlineMayBeEarlier は、期限が新しくできたか早まったかもしれないことを LockWhenIdle へ伝える。
// Vault を開いたとき、パスワードを付けたとき、自動ロックの時間を変えたときに呼ぶ。待っている側が
// 数え直すだけなので、知らせが重なったぶんは捨てる。
func (s *Service) idleDeadlineMayBeEarlier() {
	select {
	case s.idleDeadlineMoved <- struct{}{}:
	default:
	}
}
