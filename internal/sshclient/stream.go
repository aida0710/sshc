package sshclient

import (
	"context"
	"errors"
	"fmt"
	"io"

	"golang.org/x/crypto/ssh"

	"sshc/internal/connectionlog"
)

// RemoteFailureExit は、相手のコマンドが終了状態を残さずに終わったときの番号
// である。
//
// OpenSSH と同じ 255 を使う。呼び出し側は既にこの番号を「接続できなかった」
// として知っている。1 にすると「コマンドが 1 で終わった」と区別できなくなる。
const RemoteFailureExit = 255

// Streams は、相手のコマンドにつなぐ三本である。
//
// stdout と stderr を分ける。対話セッションがこれを一本にまとめているのは
// ターミナルがひとつだからで、ターミナルが無いここではその理由が無い。混ぜてしまうと、
// 出力を集めた側が、コマンドの結果と診断を区別できない。
type Streams struct {
	In  io.Reader
	Out io.Writer
	Err io.Writer
}

// Stream は、相手のコマンドをひとつ走らせ、その出力を流しながら終了状態を返す。
//
// Run と異なり出力量と実行時間に独自の上限を設けず、終了はリモートまたは ctx が決める。
//
// ターミナルは要求しない。要求すれば出力に画面制御が混ざり、集めた側が読めなく
// なる。ターミナルが要る用（`sudo` など）は、この入口の担当ではない。
//
// 保存済みの認証情報は対話接続と同じ認証の処理で使用するが、追加質問は拒否し、
// 未知のホスト鍵も受け入れない。標準入力はすべてリモートコマンドへ渡す。
//
// error はコマンドを実行できなかった場合だけ返す。リモートの終了コードは第1戻り値で返す。
func (d Dialer) Stream(
	ctx context.Context, target Target, command string, streams Streams,
) (int, error) {
	if command == "" {
		return RemoteFailureExit, errors.New("no remote command was given")
	}
	// 未知のホストを暗黙に受け入れない。Run と同じ理由である。
	strict := requireKnownHosts(target)
	// ProxyCommand is a local process, not remote command stderr. It must still
	// be visible at this CLI boundary even when connection verbosity is quiet.
	// Explicit connection-log settings also apply to
	// `sshc ssh <alias> --non-interactive -- <command>`, so -vv/-vvv diagnostics
	// appear on the CLI path as they do in the terminal.
	level := connectionlog.Notice
	if d.Verbosity != nil {
		level = d.Verbosity()
	}
	trace := newTracer(level, streams.Err)
	streams.Err = trace.writer
	trace.say(connectionlog.Full, "接続ログ：すべて（-vvv）")

	client, closers, err := d.chain(ctx, strict, noPrompt, trace)
	if err != nil {
		return RemoteFailureExit, err
	}
	defer func() {
		_ = client.Close()
		closeAll(closers)
	}()

	session, err := client.NewSession()
	if err != nil {
		return RemoteFailureExit, err
	}
	defer func() { _ = session.Close() }()

	encoded, closeEncoding, err := encodeStreams(streams, strict.Encoding)
	if err != nil {
		return RemoteFailureExit, err
	}
	session.Stdin = encoded.In
	session.Stdout = encoded.Out
	session.Stderr = encoded.Err
	for _, variable := range strict.SetEnv {
		// 拒否されても続ける。サーバーが AcceptEnv を絞っているのは普通のことで、
		// それを理由に諦める必要はない。
		_ = session.Setenv(variable.Name, variable.Value)
	}

	// ctx が終わったらセッションを閉じる。閉じなければ Run は相手が終わる
	// まで返らず、Ctrl-C を押したユーザーが待たされ続ける。
	finished := make(chan struct{})
	var keepAliveStopped <-chan struct{}
	defer func() {
		close(finished)
		if keepAliveStopped != nil {
			<-keepAliveStopped
		}
	}()

	// 設定された ServerAliveInterval を落とさない。対話セッションと同じく
	// 尊重する。長く暗黙に走るコマンドこそ、途中の機器に接続を捨てられて
	// 困る側である。既定を作りはしない（OpenSSH も
	// 既定では送らない）。設定したユーザーの指示を通すだけである。
	if keepAlive := keepAliveLoop(client, keepAliveSettings{interval: strict.KeepAlive, count: strict.KeepAliveMax, done: finished, trace: trace}); keepAlive != nil {
		stopped := make(chan struct{})
		keepAliveStopped = stopped
		go func() {
			defer close(stopped)
			keepAlive()
		}()
	}
	go func() {
		select {
		case <-ctx.Done():
			_ = session.Close()
		case <-finished:
		}
	}()

	started := trace.now()
	runErr := session.Run(command)
	describeSessionExit(trace, runErr, trace.since(started))
	encodingErr := closeEncoding()
	if cause := ctx.Err(); cause != nil {
		return RemoteFailureExit, cause
	}
	if runErr == nil && encodingErr != nil {
		return RemoteFailureExit, encodingErr
	}
	var exit *ssh.ExitError
	switch {
	case runErr == nil:
		return 0, nil
	case errors.As(runErr, &exit):
		// 終了コードは結果であって失敗ではない。相手が応答したのだから、その結果を返す。
		return exit.ExitStatus(), nil
	}
	var missing *ssh.ExitMissingError
	if errors.As(runErr, &missing) {
		return RemoteFailureExit, fmt.Errorf("the remote command ended without a status: %w", runErr)
	}
	return RemoteFailureExit, runErr
}
