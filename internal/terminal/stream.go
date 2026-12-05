package terminal

// ひとつのセッションの出力を、アタッチしているもの（ブラウザのターミナルの表示）へ
// 配る。PTY は止めない。追いつけないアタッチは、再生バッファに残っているところまで
// 先へ飛ぶ。

// Stream は、ひとつのアタッチである。
//
// 出力を写して溜めるのではなく、セッションの再生バッファの読み位置（cursor）を持つ。
// 受け手は取り出せるだけまとめて取り出すので、PTY の読み取りの大きさ（macOS の
// PTY は1回に約 1 KiB しか返さない）に左右されない。受け手が遅れて、読み位置が
// 再生バッファから押し出されたら、残っている最初のところから続ける。接続し直しても
// それより前は取り戻せないので、アタッチは外さない。
type Stream struct {
	session *Session
	// cursor と open は session.mutex で守る。
	cursor uint64
	open   bool
	// visible は、このつなぎの先のブラウザがターミナルを出しているかである。これも session.mutex の中で扱う。
	// visibility_reports.go。
	visible bool
	// ready は、取り出せる出力が届いたか、アタッチが外れたことを知らせる。
	ready chan struct{}
	// shellReplaced は、表示していたシェルが新しいシェルに替わったことを知らせる。
	// 受け手が知りたいのは替わったかどうかだけなので、知らせは 1 つ溜まれば足りる。
	shellReplaced chan struct{}
	// watchingConversation は、このつなぎの先のブラウザが、会話が変わったことを知りたいかである。session.mutex の
	// 中で扱う。conversationChanged は、その知らせである。conversation_watch.go。
	watchingConversation bool
	conversationChanged  chan struct{}
}

func newStream(session *Session, cursor uint64) *Stream {
	return &Stream{
		session: session, cursor: cursor, open: true, visible: true,
		ready: make(chan struct{}, 1), shellReplaced: make(chan struct{}, 1), conversationChanged: make(chan struct{}, 1),
	}
}

// Ready は、Take で取り出せる出力が届いたか、アタッチが外れたことを知らせる。
func (s *Stream) Ready() <-chan struct{} { return s.ready }

// StreamRead は、Take が取り出した出力である。
type StreamRead struct {
	Data []byte
	// Start は Data の最初のバイトの位置である。
	Start uint64
	// Skipped は、前に取り出した出力と Start のあいだが、受け手が遅れているうちに
	// 再生バッファから押し出されたことを表す。Data は空のこともある。
	Skipped bool
	// Screen は、Skipped のとき、Start の時点の画面を表示させる列である
	// （screen_checkpoint.go）。受け手は Data より先に書く。
	Screen string
}

// Replay は、アタッチしたときに送る出力である。
type Replay struct {
	RingRead
	// Screen は、Truncated のとき、Start の時点の画面を表示させる列である
	// （screen_checkpoint.go）。受け手は Data より先に書く。
	Screen string
	// Sizes は、Start からの出力を書いたときのターミナルの大きさと、その後の変更である。受け手は
	// その大きさで書いてから自分の大きさへ戻す。シェルの行の編集は書いた時の幅を前提に
	// カーソルを動かすので、別の幅で流し直すと行の途中が消える。
	Sizes []SizeAt
}

// SizeAt は、出力の位置 At から後の出力が Size のターミナルへ書かれたことを表す。
type SizeAt struct {
	At   uint64
	Size Size
}

// Take は、届いている出力を limit バイトまで取り出す。open は、アタッチが外れて
// 残りも取り出し終えたら false になる。
func (s *Stream) Take(limit int) (read StreamRead, open bool) {
	session := s.session
	session.mutex.Lock()
	defer session.mutex.Unlock()
	output, _ := session.readOutputLocked(s.cursor, limit)
	s.cursor = output.Next
	// 取り出し残しと、外れたことは、次の Take で受け取らせる。
	if output.Next < output.End || !s.open {
		s.signal()
	}
	read = StreamRead{Data: output.Data, Start: output.Start, Skipped: output.Truncated, Screen: output.Screen}
	return read, s.open || len(read.Data) > 0 || read.Skipped
}

func (s *Stream) signal() {
	select {
	case s.ready <- struct{}{}:
	default:
	}
}

// ShellReplaced は、再接続でシェルが替わるたびに知らせる。ブラウザが前のシェルへ
// 送るつもりで確認していた貼り付けを取り消すのに使う。
func (s *Stream) ShellReplaced() <-chan struct{} { return s.shellReplaced }

func (s *Stream) announceShellReplaced() {
	select {
	case s.shellReplaced <- struct{}{}:
	default:
		// 前の知らせがまだ読まれていない。それが既に「替わった」と伝えている。
	}
}

// closeLocked はアタッチを外す。届いている出力は、受け手が取り出し終えるまで
// 取り出せる。session.mutex を持って呼ぶ。
func (s *Stream) closeLocked() {
	if !s.open {
		return
	}
	s.open = false
	s.signal()
}

// CanAttachFrom は、cursor が、このセッションが書いた出力の範囲にあるかを返す。古い cursor は有効で、
// 切り詰めたものとして印が付く。書き手より先の cursor は有効でない。
func (s *Session) CanAttachFrom(cursor uint64) bool {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.buffer.CanReadFrom(cursor)
}

// AttachFrom は、cursor より後ろの出力だけを返し、続けて今の出力を追う。この2つは切れ目なく行う。ストリームは、
// 範囲を読んだのと同じロックの中で、流し直しが終わるところから始まるので、流し直しと今の出力のあいだに
// 落ちるものが無い。
func (s *Session) AttachFrom(cursor uint64) (Replay, *Stream, bool) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	replay, ok := s.readOutputLocked(cursor, s.buffer.Capacity())
	if !ok {
		return Replay{}, nil, false
	}
	stream := newStream(s, replay.Next)
	if s.exited != nil {
		// 終了済みのセッションにライブの出力は無い。読めるものを渡してから閉じる。
		stream.closeLocked()
		return replay, stream, true
	}
	s.streams[stream] = true
	s.queueReply(s.visibilityChangedLocked())
	return replay, stream, true
}

// readOutputLocked は、cursor 以後の出力を limit バイトまで読む。cursor が再生
// バッファより古いときは、Truncated を立て、バッファが手放した出力が残した画面
// （Screen）と、その続きの出力を返す。続きはエスケープシーケンスの途中から
// 始まらない。s.mutex を持って呼ぶ。
func (s *Session) readOutputLocked(cursor uint64, limit int) (Replay, bool) {
	if !s.buffer.CanReadFrom(cursor) {
		return Replay{}, false
	}
	if cursor >= s.buffer.Oldest() {
		read, ok := s.buffer.ReadAvailableFrom(cursor, limit)
		return Replay{RingRead: read, Sizes: s.screen.sizesFrom(read.Start)}, ok
	}
	screen, position := s.screen.snapshot()
	read, ok := s.buffer.ReadAvailableFrom(position, limit)
	read.Truncated = true
	return Replay{RingRead: read, Screen: screen, Sizes: s.screen.sizesFrom(read.Start)}, ok
}

// Detach は接続を解除する。セッション自体は継続する。
func (s *Session) Detach(stream *Stream) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	delete(s.streams, stream)
	stream.closeLocked()
	s.stopUnwatchedConversationLocked()
	s.queueReply(s.visibilityChangedLocked())
}

// closeStreams は、アタッチしているものをすべて外す。
func (s *Session) closeStreams() {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	s.closeStreamsLocked()
}

// closeStreamsLocked は closeStreams と同じことを、mutex を持った呼び出し側から行う。
func (s *Session) closeStreamsLocked() {
	for stream := range s.streams {
		delete(s.streams, stream)
		stream.closeLocked()
	}
	s.stopUnwatchedConversationLocked()
}

// announceShellReplacedLocked は、アタッチしているものへシェルが替わったことを知らせる。
func (s *Session) announceShellReplacedLocked() {
	for stream := range s.streams {
		stream.announceShellReplaced()
	}
}

// publish は、出力をバッファへ書き、アタッチしているものへ届いたと知らせる。
func (s *Session) publish(chunk []byte) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	s.screen.keepUp(s.buffer, chunk)
	_, _ = s.buffer.Write(chunk)
	s.screen.settle(s.buffer)
	for stream := range s.streams {
		stream.signal()
	}
}
