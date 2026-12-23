package browserauth

import "sshc/internal/randomid"

// ForgetOthers は、提示された token の登録だけを残し、ほかの登録をすべて消す。差し替え猶予中の
// 旧 token も同じ登録を指すので、その登録を残す。token が空か、どの登録のものでもなければ、
// すべての登録を消す。
func (s *Store) ForgetOthers(presented string) error {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return err
	}
	live := s.live(stored.Registrations)
	s.pruneRotations(live)
	stored.Registrations = nil
	if index := s.currentRegistration(live, presented); index >= 0 {
		stored.Registrations = []registration{live[index]}
	}
	if err := s.write(stored); err != nil {
		return err
	}
	s.pruneRotations(stored.Registrations)
	return nil
}

// currentRegistration は、presented が今の token か、退役していない旧 token（差し替え猶予中か、差し替え後の
// token を保存し終えたと分かっていないもの）である登録の位置を返す。無ければ -1 を返す。mutex を持って呼ぶ。
func (s *Store) currentRegistration(live []registration, presented string) int {
	if !randomid.IsToken(presented) {
		return -1
	}
	presentedHash := hashToken(presented)
	if index := indexOf(live, presentedHash, currentHash); index >= 0 {
		return index
	}
	if recent, ok := s.rotations[presentedHash]; ok {
		return indexOf(live, hashToken(recent.token), currentHash)
	}
	return indexOf(live, presentedHash, unconfirmedHash)
}

// Caller は、操作を求めたブラウザである。どちらも空なら、ブラウザからの操作ではない（CLI）。
type Caller struct {
	SessionID string
	// BrowserToken は、そのブラウザの登録 token。登録していないブラウザでは空。
	BrowserToken string
}

// SignOutOthers は、caller のほかのブラウザをすべてサインアウトさせる。セッションを失効させ、登録を消す。
// CLI の一回の実行に貸したセッションは残す。
//
// セッションを先に失効させる。登録を消す書き込みが失敗しても、今つながっているブラウザは残らない。
func (e Entrance) SignOutOthers(caller Caller) error {
	if e.Sessions != nil {
		e.Sessions.RevokeOtherBrowsers(caller.SessionID)
	}
	if e.Registrations == nil {
		return nil
	}
	return e.Registrations.ForgetOthers(caller.BrowserToken)
}
