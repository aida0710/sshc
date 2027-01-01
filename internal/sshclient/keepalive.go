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
	// trace は、接続ログの行をその場で書く書き先である。
	trace *tracer
	// closingTrace は、切断の理由の行（応答が無かった回と、上限に達したこと）を溜める書き先である。対話の Session が
	// 渡し、上限に達したときにだけまとめて書く（session_trace.go の closingLog）。nil なら、理由も trace へその場で書く。
	closingTrace *tracer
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

// keepAliveLoop は、keepalive を間隔ごとに送り、続けて設定の回数だけ相手から何も届かなければ、接続を閉じる。
func keepAliveLoop(client *ssh.Client, settings keepAliveSettings) func() {
	if settings.interval <= 0 {
		return nil
	}
	count := keepAliveCount(settings.count)
	return func() {
		ticker := time.NewTicker(settings.interval)
		defer ticker.Stop()
		// unanswered は、続けて応答が無かった回の行である。応答が戻れば、切断の理由ではなくなるので捨てる。
		var unanswered []string
		// awaited は、答えを待っている keepalive である。答えが届くまで次を送らない。x/crypto/ssh は前の答えを待つあいだ
		// 次を送らずに溜めるので、答えずにデータだけを送り続ける相手では、待つ goroutine が間隔ごとに増えてしまう。
		var awaited *keepAliveRequest
		var sentAt time.Time
		for {
			select {
			case <-settings.done:
				return
			case <-ticker.C:
			}
			if awaited == nil {
				sentAt = settings.trace.now()
				settings.trace.say(connectionlog.Full, "keepaliveを送信します。")
				awaited = sendKeepAlive(client)
			}
			ended, err := awaited.awaitPeer(settings.interval, settings.done)
			waited := connectionlog.Elapsed(settings.trace.since(sentAt))
			if ended {
				awaited = nil
			}
			if err == nil {
				settings.describeLivingPeer(ended, waited)
				unanswered = nil
				continue
			}
			if errors.Is(err, context.Canceled) {
				return
			}
			line := fmt.Sprintf("keepaliveの応答がありません（連続%d/%d回、%s）：%v", len(unanswered)+1, count, waited, err)
			unanswered = append(unanswered, line)
			if settings.closingTrace == nil {
				settings.trace.say(connectionlog.Detailed, "%s", line)
			}
			if len(unanswered) < count {
				continue
			}
			reasonTrace := settings.trace
			if settings.closingTrace != nil {
				reasonTrace = settings.closingTrace
				reasonTrace.say(connectionlog.Detailed, "%s", strings.Join(unanswered, "\n"))
			}
			reasonTrace.say(connectionlog.Brief, "keepaliveの連続失敗が上限に達したため、SSH接続を切断します。")
			settings.disconnect()
			return
		}
	}
}

// describeLivingPeer は、相手が生きていると分かった理由を接続ログに書く。answered は、keepalive の答えが届いたかで
// ある。届いていなければ、ほかのデータが届いている。
func (settings keepAliveSettings) describeLivingPeer(answered bool, waited time.Duration) {
	if answered {
		settings.trace.say(connectionlog.Full, "keepaliveの応答を受信しました（%s）。", waited)
		return
	}
	settings.trace.say(connectionlog.Full, "keepaliveの応答を待っています（%s）。ほかのデータを受信しているため、接続を続けます。", waited)
}

// OpenSSH's default when ServerAliveCountMax is unset.
const defaultKeepAliveCount = 3

func keepAliveCount(configured int) int {
	if configured <= 0 {
		return defaultKeepAliveCount
	}
	return configured
}

// keepAliveRequest は、送った1回の keepalive である。
type keepAliveRequest struct {
	client *ssh.Client
	// result は、答えが届くか輸送が終わると、その結果を1回だけ受け取れる。
	result <-chan error
}

// sendKeepAlive は、keepalive を1回送り、答えを待たずに返す。断る答えも、相手が生きている印なので失敗にしない。
func sendKeepAlive(client *ssh.Client) *keepAliveRequest {
	// 待つのをやめたあとに届いた答えで、送った goroutine を止めないよう、1つ溜められるようにする。
	result := make(chan error, 1)
	go func() {
		_, _, err := client.SendRequest("keepalive@openssh.com", true, nil)
		result <- err
	}()
	return &keepAliveRequest{client: client, result: result}
}

// awaitPeer は、limit のうちに相手から何かが届くかを待つ。この keepalive の答えのほかのものでも、届けば相手は生きている。
// 大きいファイルの転送や長い出力のあいだは、答えが先に積まれたデータの後ろに並んで遅れる。OpenSSH の ssh も、何かを
// 受け取るたびに、応答の無い回数を 0 に戻す。
//
// 何も届かなければ context.DeadlineExceeded を、done が先に閉じれば context.Canceled を返す。ended は、この keepalive の
// 結果が出たかである。false なら答えをまだ待っていて、もう一度呼べる。
func (request *keepAliveRequest) awaitPeer(limit time.Duration, done <-chan struct{}) (ended bool, err error) {
	before := receivedBytes(request.client)
	timer := time.NewTimer(limit)
	defer timer.Stop()
	select {
	case err := <-request.result:
		return true, err
	case <-timer.C:
		if receivedBytes(request.client) != before {
			return false, nil
		}
		return false, context.DeadlineExceeded
	case <-done:
		return false, context.Canceled
	}
}

// checkPeer は、keepalive を1回送り、limit のうちに相手から何かが届くかを確かめる。返すエラーは awaitPeer と同じである。
func checkPeer(client *ssh.Client, limit time.Duration, done <-chan struct{}) error {
	_, err := sendKeepAlive(client).awaitPeer(limit, done)
	return err
}
