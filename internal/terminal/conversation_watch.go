package terminal

import (
	"context"
	"time"

	"sshc/internal/claudecode"
)

// チャットを出しているブラウザは、セッションの前面の Claude Code の会話を、変わったときだけ読み直したい。エンジンは、
// 見てほしいと言ったストリームがあるあいだ、会話の記録の大きさと時刻（Revision）を確かめ、変わったらそのストリームへ
// 知らせる。ブラウザが決まった間隔で会話を聞き直す代わりである。リモートセッションでは、この見張りは実行先のエンジンで
// 動き、知らせはターミナルのストリームと一緒に取り次がれる。

const (
	// conversationCheckInterval は、持っている記録の Revision を確かめる間隔である。ローカルでは stat 1回、SSH の
	// セッションでは SFTP の stat 1往復で済むので、打った発言がすぐ出る短さにする。
	conversationCheckInterval = 250 * time.Millisecond
	// conversationFindEvery は、前面の Claude Code と、それが書いている記録を探し直す回数の間隔である（1.5秒ごと）。
	// 探すのは重い（ローカルは /proc を全部読み、SSH は SFTP を何往復もする）ので、ブラウザが会話を聞き直していた
	// 間隔より短くしない。これで、Claude Code の起動と終了、/resume や /clear で記録が替わったことに気付く。
	conversationFindEvery = 6
)

// conversationWatch は、1つのセッションの会話の見張りである。Session.mutex が守る。
type conversationWatch struct {
	stop context.CancelFunc
	// checked は、最初の確かめが済んだかである。済むまでは、見始めたストリームにも知らせない。
	checked bool
	// watched は、最後の確かめで、会話の記録を見つけていたかである。
	watched bool
}

// SetStreamWatchingConversation は、stream の先のブラウザが、会話が変わったことを知りたいかを覚える。知りたい
// ストリームが1つでもあるあいだ、見張りを動かす。見始めたストリームには、すでに確かめた結果をすぐ知らせる。
func (s *Session) SetStreamWatchingConversation(stream *Stream, watching bool) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if !s.streams[stream] || stream.watchingConversation == watching {
		return
	}
	stream.watchingConversation = watching
	if !watching {
		s.stopUnwatchedConversationLocked()
		return
	}
	if s.conversation == nil {
		s.startConversationWatchLocked()
		return
	}
	if s.conversation.checked {
		stream.announceConversationChanged()
	}
}

// ConversationWatched は、エンジンがこのセッションの会話の記録を見ていて、変わったら知らせられるかを返す。
func (s *Stream) ConversationWatched() bool {
	s.session.mutex.Lock()
	defer s.session.mutex.Unlock()
	return s.session.conversation != nil && s.session.conversation.watched
}

// ConversationChanged は、会話が変わったかもしれないとき（見始めたとき、記録が変わったとき、見つかったとき、
// 見失ったとき）に知らせる。
func (s *Stream) ConversationChanged() <-chan struct{} { return s.conversationChanged }

func (s *Stream) announceConversationChanged() {
	select {
	case s.conversationChanged <- struct{}{}:
	default:
		// 前の知らせがまだ読まれていない。受け手は知らせを受けてから今の会話を読むので、1つで足りる。
	}
}

func (s *Session) startConversationWatchLocked() {
	ctx, stop := context.WithCancel(context.Background())
	watch := &conversationWatch{stop: stop}
	s.conversation = watch
	go s.watchConversation(ctx, watch)
}

// stopUnwatchedConversationLocked は、会話を知りたいストリームが残っていなければ、見張りを止める。
func (s *Session) stopUnwatchedConversationLocked() {
	if s.conversation == nil {
		return
	}
	for stream := range s.streams {
		if stream.watchingConversation {
			return
		}
	}
	s.conversation.stop()
	s.conversation = nil
}

// watchConversation は、ctx が取り消されるまで、会話の記録を確かめ、変わったら知らせる。確かめは重ねない。
func (s *Session) watchConversation(ctx context.Context, watch *conversationWatch) {
	ticker := time.NewTicker(conversationCheckInterval)
	defer ticker.Stop()
	follower := conversationFollower{session: s}
	announced, first := "", true
	for {
		revision := follower.revision(ctx)
		if first || revision != announced {
			first, announced = false, revision
			s.announceConversation(watch, revision != "")
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// announceConversation は、watch がまだこのセッションの見張りなら、確かめた結果を覚え、知りたいストリームに知らせる。
func (s *Session) announceConversation(watch *conversationWatch, watched bool) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.conversation != watch {
		return
	}
	watch.checked, watch.watched = true, watched
	for stream := range s.streams {
		if stream.watchingConversation {
			stream.announceConversationChanged()
		}
	}
}

// conversationFollower は、前面の Claude Code の会話の記録を1つ持ち、その Revision を確かめる。
type conversationFollower struct {
	session    *Session
	transcript claudecode.Transcript
	holding    bool
	checks     int
}

// revision は、持っている記録の今の Revision を返す。記録が無ければ ""。conversationFindEvery 回ごとに、記録を
// 探し直す。記録を読めなくなったら手放し、次に探すまで "" を返す。
func (f *conversationFollower) revision(ctx context.Context) string {
	if f.checks%conversationFindEvery == 0 {
		// 記録は ctx で読む（SSH のセッションでは、記録を読む口が ctx を持つ）ので、見張りの ctx で探す。
		foreground, err := f.session.ForegroundClaudeCode(ctx)
		f.transcript, f.holding = foreground.Transcript, err == nil
	}
	f.checks++
	if !f.holding {
		return ""
	}
	revision, err := f.transcript.Revision()
	if err != nil {
		f.holding = false
		return ""
	}
	return revision
}
