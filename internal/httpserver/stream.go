package httpserver

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/coder/websocket"
	"github.com/labstack/echo/v5"

	"sshc/internal/terminal"
)

// フレームの形。
//
//   - バイナリフレーム、PTY の生バイト列。サーバー→クライアントは出力、
//     クライアント→サーバーは打鍵。base64 を挟まない。
//   - テキストフレーム、JSON の制御メッセージ。
//
// clientMessage は、ブラウザからの制御メッセージである。大きさを変えたか、
// 出力をどこまで解析し終えたか（outputFlow）か、ターミナルを見せているか
// （visibility reports、internal/terminal/visibility_reports.go）か、会話が変わったことを
// 知りたいか（internal/terminal/conversation_watch.go）を持つ。
type clientMessage struct {
	Resize *struct {
		Cols int `json:"cols"`
		Rows int `json:"rows"`
	} `json:"resize,omitempty"`
	Ack               *uint64 `json:"ack,omitempty"`
	Visible           *bool   `json:"visible,omitempty"`
	WatchConversation *bool   `json:"watchConversation,omitempty"`
}

// conversationMessage は、セッションの前面の Claude Code の会話が変わったかもしれないことを伝える。ブラウザは
// 受け取ったら会話を読み直す。Watched は、エンジンが会話の記録を見ていて、次に変わったときも知らせられるかで
// ある。見ていなければ（記録が無い、探せない）、ブラウザは自分で聞き直す。
type conversationMessage struct {
	Conversation struct {
		Watched bool `json:"watched"`
	} `json:"conversation"`
}

type exitMessage struct {
	Exit struct {
		Code   int    `json:"code"`
		Signal string `json:"signal"`
		// ConnectionLost は、プログラムではなく SSH の接続が終わったことを表す。
		ConnectionLost bool `json:"connectionLost,omitempty"`
	} `json:"exit"`
}

type replayMessage struct {
	Replay struct {
		Start     uint64 `json:"start"`
		Next      uint64 `json:"next"`
		End       uint64 `json:"end"`
		Truncated bool   `json:"truncated"`
		// Screen は、Truncated のとき、start の時点の画面を表示させる列である。
		// ブラウザは再生するバイトより先に書く（terminal.Replay）。
		Screen string `json:"screen,omitempty"`
		// Sizes は、出力を書いたときのターミナルの大きさ。ブラウザはその大きさで再生してから
		// 自分の大きさへ戻す（terminal.Replay）。
		Sizes []replaySize `json:"sizes,omitempty"`
	} `json:"replay"`
}

// replaySize は、出力の位置 at から後の出力が cols×rows のターミナルへ書かれたことを表す。
type replaySize struct {
	At   uint64 `json:"at"`
	Cols uint16 `json:"cols"`
	Rows uint16 `json:"rows"`
}

// skippedMessage は、ブラウザが遅れているうちに再生バッファから押し出された出力を
// 飛ばしたことを伝える。次のバイナリフレームは start から始まる。ブラウザは
// cursor を start へ進め、screen を書いてから続きを書く。
type skippedMessage struct {
	Skipped struct {
		Start  uint64 `json:"start"`
		Screen string `json:"screen,omitempty"`
	} `json:"skipped"`
}

// shellReplacedMessage は、表示していたシェルが再接続で新しいシェルに替わったことを
// 伝える。ブラウザは、前のシェルへ送るつもりで確認していた貼り付けを取り消す。
type shellReplacedMessage struct {
	ShellReplaced struct{} `json:"shellReplaced"`
}

const (
	// maxKeystrokeFrame は、一度の打鍵として受け取る上限である。貼り付けは
	// これより大きくなりうるので、ユーザーが打つ 1 文字ではなく 1 画面分を基準にする。
	maxKeystrokeFrame = 1 << 20
	// writeTimeout は、1 フレームを書き出すのに許す時間である。これを超える
	// クライアントは読んでいない。落とすが、PTY は止めない。
	writeTimeout = 10 * time.Second
)

// Stream は、セッションひとつへ接続する。
//
// 認可はチケットひとつである。使い捨てで、ひとつのセッション ID に束縛され、
// 10 秒で失効する。無効・期限切れ・使用済みのいずれも、アップグレードせずに
// 403 を返す。101 を返してから閉じると、拒否の理由がブラウザ側で
// 「接続できたのに切れた」と区別できなくなる。
//
// チケットを求めたサインインのセッションが失効していれば、チケットがあっても 403 で断る。接続したあとに
// 失効させたら（サインアウト、マスターパスワードの変更など）、入出力を切る。
//
// Vault がロックされているあいだは、チケットがあっても 409 で断る。ロックの直前に発行した
// チケットが、ロックのあとに使えてはならない。接続したあとにロックされたら、入出力を切る。
// セッションは切らないので、ロックを解除すれば新しいチケットで同じセッションへ接続し直せる。
func (h TerminalHandlers) Stream(c *echo.Context) error {
	request := c.Request()
	response := c.Response()

	// Origin は WebSocket でも送られるので、ここでも完全一致を確認する。
	// これはチケットの代わりではなく、その手前に置くもう一枚である。
	if request.Header.Get(echo.HeaderOrigin) != h.ExpectedOrigin {
		return c.NoContent(http.StatusForbidden)
	}
	// Sec-Fetch-Site がハンドシェイクに付くかはブラウザ次第である。付いたものは
	// 検査し、付かないものはチケットと Origin だけで判断する。付くと決め打つと
	// 送らないブラウザでターミナルが開けなくなり、無視すると送るブラウザで一枚失う。
	if site := request.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" {
		return c.NoContent(http.StatusForbidden)
	}

	whileUnlocked, release, unlocked := h.WatchLock.untilLocked(request.Context())
	if !unlocked {
		return problem(c, http.StatusConflict, "vault_locked")
	}
	defer release()

	claim, ok := h.Tickets.Redeem(request.URL.Query().Get("ticket"))
	if !ok {
		return c.NoContent(http.StatusForbidden)
	}
	whileSignedIn, releaseSession, signedIn := h.WatchSession.untilRevoked(whileUnlocked, claim.Requester)
	if !signedIn {
		return c.NoContent(http.StatusForbidden)
	}
	defer releaseSession()
	session, ok := h.Registry.Lookup(claim.SessionID)
	if !ok {
		return c.NoContent(http.StatusForbidden)
	}

	connection, err := websocket.Accept(response, request, &websocket.AcceptOptions{
		// Origin はこちらが上で確認済みである。ライブラリ側の照合は Host
		// ヘッダーとの比較であり、こちらは期待するオリジンそのものと比べている。
		InsecureSkipVerify: true,
	})
	if err != nil {
		return nil
	}
	// クライアントから届くのは打鍵と小さい制御フレームだけである。
	connection.SetReadLimit(maxKeystrokeFrame)

	h.pump(whileSignedIn, connection, session, claim.Cursor)
	return nil
}

// pump は、接続しているあいだ両方向を運ぶ。
//
// coder/websocket は同時に 1 つの読み手と 1 つの書き手を許すので、打鍵は
// このゴルーチン、出力と終了は別のゴルーチンが扱う。
func (h TerminalHandlers) pump(parent context.Context, connection *websocket.Conn, session *terminal.Session, cursor uint64) {
	ctx, stop := context.WithCancel(parent)
	defer stop()

	replay, stream, ok := session.AttachFrom(cursor)
	if !ok {
		_ = connection.Close(websocket.StatusPolicyViolation, "the replay cursor is ahead")
		return
	}
	defer session.Detach(stream)

	flow := newOutputFlow()
	writerDone := make(chan struct{})
	go func() {
		defer close(writerDone)
		defer stop()
		// メタデータを先に送る。ブラウザは replay のバイトを既読 cursor に
		// 二重加算せず、リングから脱落した場合だけ decoder を初期化できる。
		var announced replayMessage
		announced.Replay.Start = replay.Start
		announced.Replay.Next = replay.Next
		announced.Replay.End = replay.End
		announced.Replay.Truncated = replay.Truncated
		announced.Replay.Screen = replay.Screen
		for _, size := range replay.Sizes {
			announced.Replay.Sizes = append(announced.Replay.Sizes, replaySize{At: size.At, Cols: size.Size.Cols, Rows: size.Size.Rows})
		}
		encoded, err := json.Marshal(announced)
		if err != nil || !writeFrame(ctx, connection, websocket.MessageText, encoded) {
			return
		}
		// 再アタッチ時は、指定 cursor 以後だけを送り、その後ライブ出力へ継ぐ。
		if len(replay.Data) > 0 {
			if !writeFrame(ctx, connection, websocket.MessageBinary, replay.Data) {
				return
			}
			flow.wrote(len(replay.Data))
		}
		if !forwardOutput(ctx, connection, stream, flow) {
			return
		}
		if info := session.Exit(); info != nil {
			var message exitMessage
			message.Exit.Code, message.Exit.Signal = info.Code, info.Signal
			message.Exit.ConnectionLost = info.TransportLost
			if encoded, err := json.Marshal(message); err == nil {
				writeFrame(ctx, connection, websocket.MessageText, encoded)
			}
		}
		_ = connection.Close(websocket.StatusNormalClosure, "")
	}()

	for {
		kind, payload, err := connection.Read(ctx)
		if err != nil {
			break
		}
		switch kind {
		case websocket.MessageBinary:
			// 打鍵はそのまま PTY へ。終了済みへの書き込みは暗黙に捨てる。
			// 相手はもう居らず、それは切断ではないからだ。
			if _, err := session.Write(payload); err != nil && !errors.Is(err, terminal.ErrExited) {
				stop()
			}
		case websocket.MessageText:
			var message clientMessage
			if err := json.Unmarshal(payload, &message); err != nil {
				continue
			}
			if message.Ack != nil {
				flow.acknowledge(*message.Ack)
			}
			if message.Visible != nil {
				session.SetStreamVisible(stream, *message.Visible)
			}
			if message.WatchConversation != nil {
				session.SetStreamWatchingConversation(stream, *message.WatchConversation)
			}
			if message.Resize == nil {
				continue
			}
			// 範囲の外は TIOCSWINSZ へ渡さない。壊れた幅で描くより、
			// 前の幅のままの方がよい。
			_ = session.Resize(terminal.Size{
				Cols: clampDimension(message.Resize.Cols),
				Rows: clampDimension(message.Resize.Rows),
			})
		}
	}

	// 読み側が終わったので、書き側も停止する。WebSocket が切れてもセッションは
	// 死なない。同じ ID へ新しいチケットで接続し直せる。
	stop()
	session.Detach(stream)
	<-writerDone
	_ = connection.CloseNow()
}

// forwardOutput は、出力と、シェルの差し替えと会話の変化の知らせを、出力が閉じるまで送る。
// 届いている出力はまとめて送り、ブラウザが追いつくまでは待つ（outputFlow）。
// 書き出しに失敗したら false を返す。
func forwardOutput(ctx context.Context, connection *websocket.Conn, stream *terminal.Stream, flow *outputFlow) bool {
	for {
		select {
		case <-stream.Ready():
			if !flow.waitForRoom(ctx) {
				return false
			}
			// 取り出し残しがあれば、Take が Ready をもう一度知らせる。1 フレームずつ
			// 戻るのは、出力が絶えないあいだもシェルの差し替えを知らせるためである。
			output, open := stream.Take(maxOutputFrame)
			if !open {
				return true
			}
			if output.Skipped && !writeSkipped(ctx, connection, output.Start, output.Screen) {
				return false
			}
			if len(output.Data) == 0 {
				continue
			}
			if !writeFrame(ctx, connection, websocket.MessageBinary, output.Data) {
				return false
			}
			flow.wrote(len(output.Data))
		case <-stream.ShellReplaced():
			encoded, err := json.Marshal(shellReplacedMessage{})
			if err != nil || !writeFrame(ctx, connection, websocket.MessageText, encoded) {
				return false
			}
		case <-stream.ConversationChanged():
			var message conversationMessage
			message.Conversation.Watched = stream.ConversationWatched()
			encoded, err := json.Marshal(message)
			if err != nil || !writeFrame(ctx, connection, websocket.MessageText, encoded) {
				return false
			}
		}
	}
}

// writeSkipped は、次の出力が start から始まり、その手前が飛ばされたことを伝える。
// screen は start の時点の画面である。
func writeSkipped(ctx context.Context, connection *websocket.Conn, start uint64, screen string) bool {
	var message skippedMessage
	message.Skipped.Start = start
	message.Skipped.Screen = screen
	encoded, err := json.Marshal(message)
	return err == nil && writeFrame(ctx, connection, websocket.MessageText, encoded)
}

func clampDimension(value int) uint16 {
	if value < 0 || value > terminal.MaxCols {
		return 0
	}
	return uint16(value)
}

func writeFrame(ctx context.Context, connection *websocket.Conn, kind websocket.MessageType, payload []byte) bool {
	writeCtx, cancel := context.WithTimeout(ctx, writeTimeout)
	defer cancel()
	return connection.Write(writeCtx, kind, payload) == nil
}
