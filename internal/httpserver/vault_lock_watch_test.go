package httpserver

import "sync"

// lockableVault は、テストがロックする時点を決められる Vault の役である。開いた状態で始まる。
type lockableVault struct {
	mutex    sync.Mutex
	locked   chan struct{}
	isLocked bool
	// watches は、ロックの状態を読んだ回数である。
	watches int
}

func newLockableVault() *lockableVault {
	return &lockableVault{locked: make(chan struct{})}
}

func (v *lockableVault) watch() (<-chan struct{}, bool) {
	v.mutex.Lock()
	defer v.mutex.Unlock()
	v.watches++
	if v.isLocked {
		return nil, false
	}
	return v.locked, true
}

func (v *lockableVault) watchedTimes() int {
	v.mutex.Lock()
	defer v.mutex.Unlock()
	return v.watches
}

func (v *lockableVault) lock() {
	v.mutex.Lock()
	defer v.mutex.Unlock()
	if v.isLocked {
		return
	}
	v.isLocked = true
	close(v.locked)
}

func (v *lockableVault) unlock() {
	v.mutex.Lock()
	defer v.mutex.Unlock()
	if !v.isLocked {
		return
	}
	v.isLocked = false
	v.locked = make(chan struct{})
}

// unlockedWhile は、ロックの時点を伝えない Vault の役である。開いているかだけを unlocked が答える。
func unlockedWhile(unlocked func() bool) vaultLockWatch {
	return func() (<-chan struct{}, bool) { return nil, unlocked() }
}
