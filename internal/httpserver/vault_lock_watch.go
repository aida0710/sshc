package httpserver

import "context"

// vaultLockWatch は、Vault が今開いているかと、開いているなら次にロックされたときに閉じるチャネルを返す
// （secret.Service.WatchLock）。nil は、安全側としてロック中と扱う。
type vaultLockWatch func() (locked <-chan struct{}, unlocked bool)

func (watch vaultLockWatch) unlocked() bool {
	if watch == nil {
		return false
	}
	_, unlocked := watch()
	return unlocked
}

// untilLocked は、Vault がロックされたら終わる context を返す。ロック中なら unlocked が false で、
// ほかの戻り値は nil である。
//
// WebSocket のように、確かめたあとも続く通信のためにある。開くときに確かめるだけでは、開いたあとの
// ロックで切れない。呼び出し側は、通信を終えたら release を呼ぶ。
func (watch vaultLockWatch) untilLocked(parent context.Context) (whileUnlocked context.Context, release context.CancelFunc, unlocked bool) {
	if watch == nil {
		return nil, nil, false
	}
	locked, unlocked := watch()
	if !unlocked {
		return nil, nil, false
	}
	whileUnlocked, release = context.WithCancel(parent)
	go func() {
		select {
		case <-locked:
			release()
		case <-whileUnlocked.Done():
		}
	}()
	return whileUnlocked, release, true
}
