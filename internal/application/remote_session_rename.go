package application

import (
	"path/filepath"

	"sshc/internal/remoteengine"
	"sshc/internal/storage"
)

// connectionRename は、接続名の変更の前と後の名前である。
type connectionRename struct{ from, to string }

// RemoteSessions は、リモートセッションの一覧（remoteengine.Manager）のうち、接続名を変える保存が使うものである。
type RemoteSessions interface {
	// WithRename は、接続名 from で覚えているものを to へ移す変更を commit へ渡す。移すものが無ければ nil を渡す。
	WithRename(from, to string, commit func(*storage.Change) (storage.Result, error)) (storage.Result, error)
}

// SetRemoteSessions は、接続名を変える保存と一緒に移すリモートセッションの一覧を渡す。一覧を持たない構成（テスト
// など）では渡さなくてよい。
func (s *Service) SetRemoteSessions(sessions RemoteSessions) {
	s.remoteSessions = sessions
}

// withRemoteSessionRenamed は、request に、リモートセッションの一覧の接続名の変更を足して commit する。一覧だけが
// 古い名前で残ると、一覧の項目が設定に無い接続先を指し、次に接続するときに失敗する。
//
// 錠は saveMutex、リモートセッションの一覧の順に取る。
func (s *Service) withRemoteSessionRenamed(
	rename *connectionRename, request storage.Request, commit func(storage.Request) (storage.Result, error),
) (storage.Result, error) {
	if rename == nil || s.remoteSessions == nil {
		return commit(request)
	}
	return s.remoteSessions.WithRename(rename.from, rename.to, func(change *storage.Change) (storage.Result, error) {
		if change != nil {
			request.Changes = append(request.Changes, *change)
		}
		return commit(request)
	})
}

// isRemoteSessionList は、absolute がリモートセッションの一覧のファイルかを返す。
//
// 一覧は、History からこのファイルだけを戻す対象にしない。一覧は ID と接続名の組を持ち、画面は ID で接続先を指す。接続名を
// 変えたあとに同じ名前の接続先を足してから戻すと、ID が足した方の接続先を指し、画面の要求が別のマシンへ届く。
func (s *Service) isRemoteSessionList(absolute string) bool {
	return absolute == filepath.Join(s.workspace.Root(), filepath.FromSlash(remoteengine.PathRelative))
}
