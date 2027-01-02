package remoteengine

import (
	"sync/atomic"

	"sshc/internal/storage"
)

// 接続名の変更。リモートセッションの一覧は接続名で接続先を指すので、設定で接続名を変えるときに一緒に移す。
//
// 開いている SSH の接続は閉じず、新しい接続名の接続先のものとして持ち続ける。同じ接続先なので、その上のターミナルと
// 要求をそのまま続けられる。接続が切れたあとは、新しい接続名で接続し直す。実行先の ID は変わらない。

// hostName は、接続先の今の接続名である。接続を試す処理は Manager の mutex の外で読むので、錠なしで読めるようにする。
type hostName struct{ value atomic.Pointer[string] }

func (n *hostName) current() string  { return *n.value.Load() }
func (n *hostName) set(alias string) { n.value.Store(&alias) }

// WithRename は、接続名 from を to に変える設定のトランザクションに、覚えているファイルの変更を載せる。commit が成功
// したら、持っている接続も to のものにする。
//
// 確定するまで mutex を持つ。先に手放すと、確定してから移すまでのあいだに来た要求が、2本目の SSH の接続を開く。
func (m *Manager) WithRename(from, to string, commit func(*storage.Change) (storage.Result, error)) (storage.Result, error) {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	result, err := m.options.Store.WithRename(from, to, commit)
	if err == nil && from != to {
		m.moveHost(from, to)
	}
	return result, err
}

// moveHost は、from の接続を to のものにする。to の名前で残っていた接続は、設定から消した接続先のものなので閉じる。残すと、
// 名前を変えた接続先の画面が、消した接続先を操作する。mutex を持って呼ぶ。
func (m *Manager) moveHost(from, to string) {
	m.closeHost(to)
	target := m.hosts[from]
	if target == nil {
		return
	}
	delete(m.hosts, from)
	target.name.set(to)
	m.hosts[to] = target
}
