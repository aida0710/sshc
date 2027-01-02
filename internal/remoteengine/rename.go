package remoteengine

import (
	"slices"
	"sync/atomic"

	"sshc/internal/storage"
)

// 接続名の変更。リモートセッションの一覧は接続名で接続先を指すので、設定で接続名を変えるときに一緒に移す。
//
// 開いている SSH の接続は閉じず、新しい接続名の接続先のものとして持ち続ける。同じ接続先なので、その上のターミナルと
// 要求をそのまま続けられる。接続が切れたあとは、新しい接続名で接続し直す。

// hostName は、接続先の今の接続名である。接続を試す処理は Manager の mutex の外で読むので、錠なしで読めるようにする。
type hostName struct{ value atomic.Pointer[string] }

func (n *hostName) current() string  { return *n.value.Load() }
func (n *hostName) set(alias string) { n.value.Store(&alias) }

// WhenRenamed は、接続先の接続名が from から to に変わるたびに呼ぶ処理を足す。Manager の mutex を持ったまま呼ぶので、
// 待たずに返り、Manager を呼び返さないこと。要求を受け始める前に足す。
func (m *Manager) WhenRenamed(action func(from, to string)) {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	m.whenRenamed = append(m.whenRenamed, action)
}

// WithRename は、接続名 from を to に変える設定のトランザクションに、覚えているファイルの変更を載せる。commit が成功
// したら、持っている接続と操作の記録も to のものにする。
//
// 確定するまで mutex を持つ。先に手放すと、確定してから移すまでのあいだに来た to への要求が、2本目の SSH の接続を開く。
func (m *Manager) WithRename(from, to string, commit func(*storage.Change) (storage.Result, error)) (storage.Result, error) {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	listed := m.isListed(from)
	result, err := m.options.Store.WithRename(from, to, commit)
	if err != nil || from == to {
		return result, err
	}
	if target := m.hosts[from]; listed || (target != nil && target.adding > 0) {
		m.formerNames.note(from, to)
	}
	if listed || m.hosts[from] != nil {
		m.moveHost(from, to)
	}
	return result, nil
}

// moveHost は、from の接続と操作の記録を to のものにする。to の名前で残っていた接続（設定から消した接続先のもの）は
// 閉じる。残すと、to への要求が、消した接続先へ届く。mutex を持って呼ぶ。
func (m *Manager) moveHost(from, to string) {
	m.closeHost(to)
	if target := m.hosts[from]; target != nil {
		delete(m.hosts, from)
		target.name.set(to)
		m.hosts[to] = target
	}
	delete(m.actions, to)
	if log := m.actions[from]; log != nil {
		delete(m.actions, from)
		m.actions[to] = log
	}
	for _, renamed := range m.whenRenamed {
		renamed(from, to)
	}
}

// CurrentName は、alias で足した実行先の、今の接続名を返す。接続名が変わったことをまだ知らない画面は、前の接続名で
// 要求を送ってくる。一覧に無い名前は、そのまま返す。
func (m *Manager) CurrentName(alias string) string {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	return m.listedName(alias)
}

// FormerNames は、実行先 alias が、このエンジンが起動してから使っていた接続名を、古い順に返す。
func (m *Manager) FormerNames(alias string) []string {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	return m.formerNames.of(alias)
}

// listedName は CurrentName である。mutex を持って呼ぶ。
func (m *Manager) listedName(alias string) string {
	engines, err := m.options.Store.Engines()
	if err != nil {
		return alias
	}
	return m.formerNames.resolve(alias, engines)
}

func (m *Manager) isListed(alias string) bool {
	engines, err := m.options.Store.Engines()
	return err == nil && slices.Contains(engines, alias)
}
