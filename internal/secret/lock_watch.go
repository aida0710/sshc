package secret

// WatchLock は、Vault が今開いているかと、開いているなら次に閉じたときに閉じるチャネルを返す。
//
// ロックをまたいで続く通信（ターミナルの入出力）が、ロックされた時点で切るために使う。二つを同じ
// mutex の中で読むので、開いていると答えたあとのロックは必ずチャネルで伝わる。別々に読むと、
// そのあいだのロックを取りこぼす。ロック中は unlocked が false で、チャネルは nil である。
func (s *Service) WatchLock() (locked <-chan struct{}, unlocked bool) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.open() == nil {
		return nil, false
	}
	if s.lockWatch == nil {
		s.lockWatch = make(chan struct{})
	}
	return s.lockWatch, true
}

// tellLockWatchers は、開いていた vault が閉じたことを WatchLock の受け手へ伝える。s.mutex を持って呼ぶ。
func (s *Service) tellLockWatchers() {
	if s.lockWatch == nil {
		return
	}
	close(s.lockWatch)
	s.lockWatch = nil
}
