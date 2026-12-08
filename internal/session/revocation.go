package session

import "crypto/sha256"

// WatchRevocation は、セッションが今有効かと、有効なら失効させたときに閉じるチャネルを返す。
//
// セッションを確かめたあとも続く通信（ターミナルの入出力）が、サインアウトなどで失効した時点で
// 切るために使う。二つを同じ mutex の中で読むので、有効と答えたあとの失効は必ずチャネルで伝わる。
// ブラウザのセッションは、期限で消すときにもチャネルを閉じる（expireLocked）。
func (m *Manager) WatchRevocation(sessionID string) (revoked <-chan struct{}, valid bool) {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	watched, valid := m.sessionLocked(sessionID)
	if !valid {
		return nil, false
	}
	return watched.revoked, true
}

// RevokeOtherBrowsers は、keepSessionID のほかの、ブラウザに発行したセッションをすべて失効させ、
// その数を返す。CLI の一回の実行に貸したセッションは残す。失効させると、実行中の転送などのコマンドが
// 途中で断られる。
func (m *Manager) RevokeOtherBrowsers(keepSessionID string) int {
	m.mutex.Lock()
	defer m.mutex.Unlock()

	kept := sha256.Sum256([]byte(keepSessionID))
	revoked := 0
	for key, sessionValue := range m.sessions {
		if sessionValue.browser && key != kept {
			m.revokeLocked(key)
			revoked++
		}
	}
	return revoked
}

// revokeLocked は、セッションを消し、WatchRevocation の受け手へ伝える。呼び出し側が m.mutex を保持し、
// key のセッションがあることを確かめてから呼ぶ。
func (m *Manager) revokeLocked(key [sha256.Size]byte) {
	close(m.sessions[key].revoked)
	delete(m.sessions, key)
}

// expireLocked は、期限に達したセッションを消す。呼び出し側が m.mutex を保持し、key のセッションがあることを
// 確かめてから呼ぶ。
//
// ブラウザのセッションは、WatchRevocation の受け手へも伝える。消したあとのセッションには、ほかのブラウザの
// サインアウト（RevokeOtherBrowsers）も登録の失効（RevokeRegistration）も届かない。伝えずに消すと、
// そのセッションで開いた通信を、あとから切る手段が無くなる。そのブラウザは、登録から入り直して通信を
// 開き直す。CLI の一回の実行に貸したセッションは伝えずに消す。リモートセッションのクライアントの
// エンジンが開いた入出力は、API を使わないまま打ち続けるあいだも切らない。
func (m *Manager) expireLocked(key [sha256.Size]byte) {
	if m.sessions[key].browser {
		m.revokeLocked(key)
		return
	}
	delete(m.sessions, key)
}
