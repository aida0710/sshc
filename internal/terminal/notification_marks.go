package terminal

// ユーザーがセッションごとに決める通知の扱いである。ミュートは、そのセッションの通知・音・未読の数を止める。状態の
// 印（OSC 7501）は止めない。手で付けた未読の印は、あとで戻るための印で、音も通知も出さない。どちらもエンジンが
// 持つので、どのブラウザにも、CLI（sshc terminal mute／unread）にも同じに見える。未読の印を消すのは、
// セッションを見た画面である。

// SetMuted は、セッションをミュートするか、ミュートを外す。ミュートしたら、Android に出ている待ちの通知を
// 取り下げ、外したら、まだ待っているプログラムをもう一度知らせる。
func (s *Session) SetMuted(muted bool) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	s.muted = muted
	s.reportBlockedProgramLocked()
}

// SetMarkedUnread は、手で付ける未読の印を付けるか外す。
func (s *Session) SetMarkedUnread(unread bool) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	s.markedUnread = unread
}

// SetMuted は、セッション id をミュートするか、ミュートを外す。
func (r *Registry) SetMuted(id string, muted bool) error {
	session, ok := r.Lookup(id)
	if !ok {
		return ErrNotFound
	}
	session.SetMuted(muted)
	return nil
}

// SetMarkedUnread は、セッション id に手で付ける未読の印を付けるか外す。
func (r *Registry) SetMarkedUnread(id string, unread bool) error {
	session, ok := r.Lookup(id)
	if !ok {
		return ErrNotFound
	}
	session.SetMarkedUnread(unread)
	return nil
}
