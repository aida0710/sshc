package terminal

// SessionEventKind は、SessionEvent の種類である。
type SessionEventKind string

const (
	SessionOpened SessionEventKind = "opened"
	// SessionConnected は、SSH の接続が使えるようになったことである。再接続のたびにも起きる。ローカルのシェルは
	// 開いた時点で使えるので、SessionOpened だけになる。
	SessionConnected SessionEventKind = "connected"
	// SessionConnectionLost は、使えていた SSH の接続が切れたことである。このあと、SessionConnected か
	// SessionEnded のどちらかになる。
	SessionConnectionLost SessionEventKind = "connection lost"
	SessionEnded          SessionEventKind = "ended"
	// SessionHandedOver は、起動し直すエンジンが、シェルを終わらせずに次のエンジンへ渡したことである。SessionAdopted は、
	// 前のエンジンのシェルを引き継いだことで、SessionOpened の代わりに起きる。
	SessionHandedOver SessionEventKind = "handed over"
	SessionAdopted    SessionEventKind = "adopted"
)

// SessionEndCause は、セッションを終わらせたものである。
type SessionEndCause string

const (
	// SessionEndedByItself は、シェルか接続が自分で終わったことである。強制終了されたシェルは Signal を持つ。
	SessionEndedByItself SessionEndCause = "itself"
	SessionEndedByUser   SessionEndCause = "user"
	// SessionEndedByEngine は、engine が止まるために終わらせたことである。
	SessionEndedByEngine SessionEndCause = "engine stop"
)

// SessionEvent は、セッションに起きたことひとつである。あとからログで原因を追うために使うので、名前、フォルダ、
// 入出力、失敗の元の文は載せない。どれもユーザーの作業の中身や、接続先が決めた文を含みうる。
type SessionEvent struct {
	Kind        SessionEventKind
	SessionID   string
	SessionKind Kind
	// Alias は接続名である。ローカルのシェルでは空。
	Alias string
	// Problem は、接続の失敗の固定コードである。無ければ空。
	Problem string
	// EndedBy、ExitCode、Signal は、SessionEnded のときだけ意味を持つ。
	EndedBy  SessionEndCause
	ExitCode int
	Signal   string
}

// reportEvent は、event にこのセッションの身元を添えて、Registry の聞き手に知らせる。聞き手はファイルに書くことが
// あるので、セッションの mutex を持たずに呼ぶ。
func (s *Session) reportEvent(event SessionEvent) {
	if s.sessionChanged == nil {
		return
	}
	event.SessionID, event.SessionKind, event.Alias = s.id, s.kind, s.alias
	s.sessionChanged(event)
}

// noteSessionEvent は、セッションの知らせを聞き手に渡す。engine が止まる途中かはセッションには分からないので、
// ここで書き足す。
func (r *Registry) noteSessionEvent(event SessionEvent) {
	if r.SessionChanged == nil {
		return
	}
	if event.EndedBy == SessionEndedByItself && r.shuttingDown() {
		event.EndedBy = SessionEndedByEngine
	}
	r.SessionChanged(event)
}

func (r *Registry) shuttingDown() bool {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	return r.closing
}
