package sshclient

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"golang.org/x/crypto/ssh"

	"sshc/internal/connectionlog"
)

type keepAliveSettings struct {
	interval time.Duration
	count    int
	done     <-chan struct{}
	// disconnect は、上限に達したときに、踏み台も含めて接続を閉じる。最後の接続先だけを閉じても、応答しないのが
	// 踏み台なら、その上に載った接続の待ちは終わらない。
	disconnect func()
	// trace は、接続ログの行の書き先である。
	trace *tracer
	// logsOnlyWhenDisconnecting は、上限に達して輸送を閉じるときにだけ、その理由の行を書くことを表す。
	// 対話の Session は、動いているプログラムの画面に割り込まないように、こうする（session_trace.go の closingLog）。
	logsOnlyWhenDisconnecting bool
}

// defaultKeepAliveInterval は、ServerAliveInterval が書かれていない接続先へ keepalive を送る間隔である。OpenSSH は
// 書かれていなければ送らないが、sshc は接続の状態を画面に出し、切れたら自動で接続し直すので、相手が黙って消えたことに
// 気づく必要がある。30 秒は、使っていない接続を NAT やファイアウォールが捨てるまでの時間（短いもので 1 分ほど）より短い。
const defaultKeepAliveInterval = 30 * time.Second

// replyLimitWithoutKeepAlive は、keepalive を送らない接続（ServerAliveInterval 0）で、
// 1 回の keepalive の応答を待つ上限である。輸送が落ちていれば待たずに失敗するので、
// ここまで待つのは応答の遅い相手だけである。OpenSSH の ServerAliveCountMax の既定
// （3 回）に 5 秒ずつを掛けた長さにする。
const replyLimitWithoutKeepAlive = 15 * time.Second

// replyLimit は、輸送が生きているかを 1 回の keepalive で確かめるときに待つ上限で
// ある。keepalive を送る接続では、切断と判断するまでの時間（間隔×回数）と同じにする。
func (settings keepAliveSettings) replyLimit() time.Duration {
	if settings.interval <= 0 {
		return replyLimitWithoutKeepAlive
	}
	return settings.interval * time.Duration(keepAliveCount(settings.count))
}

// keepAliveLoop closes the transport after the configured number of missed replies.
func keepAliveLoop(client *ssh.Client, settings keepAliveSettings) func() {
	if settings.interval <= 0 {
		return nil
	}
	count := keepAliveCount(settings.count)
	// runningTrace は、接続が続いているあいだの行の書き先である。nil の tracer は何も書かない。
	runningTrace := settings.trace
	if settings.logsOnlyWhenDisconnecting {
		runningTrace = nil
	}
	return func() {
		ticker := time.NewTicker(settings.interval)
		defer ticker.Stop()
		// unanswered は、続けて応答が無かった回の行である。応答が戻れば、切断の理由ではなくなるので捨てる。
		var unanswered []string
		for {
			select {
			case <-settings.done:
				return
			case <-ticker.C:
			}
			started := settings.trace.now()
			runningTrace.say(connectionlog.Full, "keepaliveを送信します。")
			err := keepAliveReply(client, settings.interval, settings.done)
			if err == nil {
				runningTrace.say(connectionlog.Full, "keepaliveの応答を受信しました（%s）。", connectionlog.Elapsed(settings.trace.since(started)))
				unanswered = nil
				continue
			}
			if errors.Is(err, context.Canceled) {
				return
			}
			line := fmt.Sprintf("keepaliveの応答がありません（連続%d/%d回、%s）：%v", len(unanswered)+1, count, connectionlog.Elapsed(settings.trace.since(started)), err)
			unanswered = append(unanswered, line)
			runningTrace.say(connectionlog.Detailed, "%s", line)
			if len(unanswered) < count {
				continue
			}
			if settings.logsOnlyWhenDisconnecting {
				settings.trace.say(connectionlog.Detailed, "%s", strings.Join(unanswered, "\n"))
			}
			settings.trace.say(connectionlog.Brief, "keepaliveの連続失敗が上限に達したため、SSH接続を切断します。")
			settings.disconnect()
			return
		}
	}
}

// OpenSSH's default when ServerAliveCountMax is unset.
const defaultKeepAliveCount = 3

func keepAliveCount(configured int) int {
	if configured <= 0 {
		return defaultKeepAliveCount
	}
	return configured
}

// A negative SSH reply still proves the peer is alive. Only transport errors or
// a missed deadline count as failure; a late reply must not block its goroutine.
func keepAliveReply(client *ssh.Client, limit time.Duration, done <-chan struct{}) error {
	answered := make(chan error, 1)
	go func() {
		_, _, err := client.SendRequest("keepalive@openssh.com", true, nil)
		answered <- err
	}()
	timer := time.NewTimer(limit)
	defer timer.Stop()
	select {
	case err := <-answered:
		return err
	case <-timer.C:
		return context.DeadlineExceeded
	case <-done:
		return context.Canceled
	}
}
