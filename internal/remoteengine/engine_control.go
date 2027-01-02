package remoteengine

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
)

// EngineAction は、実行先のエンジンへの、ターミナルを止める操作である。
type EngineAction string

const (
	ActionStop    EngineAction = "stop"
	ActionRestart EngineAction = "restart"
	ActionUpdate  EngineAction = "update"
)

// 接続先で走らせる sshc の引数である。確認は画面で済んでいるので、接続先の sshc には尋ねさせない。
const (
	stopArguments    = "stop"
	updateArguments  = "update --yes"
	restartArguments = "restart --yes"
	// serviceRestartArguments は、sshc restart を持たない古い sshc での再起動である。動いている
	// サービスだけを再起動する。
	serviceRestartArguments = "service restart --yes"
	versionArguments        = "version"
)

// unknownCommandExit は、sshc が知らないコマンドを断るときの終了コードである。
const unknownCommandExit = 2

// engineNotReplacedNotice は、操作が 0 で終わったのに、接続先で同じエンジンが動き続けている
// ときに、操作の出力の末尾へ足す文である。画面は、失敗の理由として出力の末尾を見せる。
const engineNotReplacedNotice = "sshc: the sshc engine on the remote host is still the one that was running before; it was not restarted"

// actionLimit は、接続先の sshc コマンドひとつが終わるまでの上限である。更新は新しいバージョンを
// 取ってきて入れ、エンジンを起動し直すまで待つので、回線が遅くても終わる長さにする。
const actionLimit = 10 * time.Minute

// versionLimit は、接続先の sshc version が終わるまでの上限である。バージョンを書くだけで、
// SSH の往復を含めても数秒で終わる。
const versionLimit = 10 * time.Second

// ErrUnknownAction は、知らない操作を指したことを表す。
var ErrUnknownAction = errors.New("unknown engine action")

// StartAction は、実行先のエンジンを止める・起動し直す・更新する操作を始め、その世代を返す。
// どれも接続先の sshc コマンドで行い、接続先の CLI と同じ確かめ方をそのまま使う。
//
// 接続先への SSH の接続までは、ここで済ませる。実行先に足していない、接続できない、と
// いった失敗は、操作を始める前に返す。操作そのものは、要求ではなく Manager の寿命で走る。
// 画面を離れても、更新を途中で止めないためである。経過と出力は ActionLog で読む。
func (m *Manager) StartAction(ctx context.Context, runTarget string, action EngineAction) (uint64, error) {
	if action != ActionStop && action != ActionRestart && action != ActionUpdate {
		return 0, ErrUnknownAction
	}
	engine, err := m.engine(runTarget)
	if err != nil {
		return 0, err
	}
	link, err := engine.link.live(ctx)
	if err != nil {
		return 0, err
	}
	log, err := m.actionLog(runTarget)
	if err != nil {
		return 0, err
	}
	generation, err := log.begin(action)
	if err != nil {
		return 0, err
	}
	err = m.goAction(func(ctx context.Context) {
		succeeded, err := engineAction{host: engine.link, link: link, log: log}.run(ctx, action)
		// エンジンが起動し直すと、受け取っていた認証情報は使えなくなる。
		engine.forgetAny()
		log.finish(succeeded, err)
	})
	if err != nil {
		log.finish(false, err)
		return 0, err
	}
	return generation, nil
}

// engineAction は、接続先ひとつで走らせる操作ひとつである。
type engineAction struct {
	// host は、接続先で動いているエンジンの handoff を読む。
	host *hostLink
	// link は、操作を始めたときの SSH の接続である。接続先の sshc はこの接続で走らせる。
	link Link
	log  *actionLog
}

// run は、action を走らせ、成功したかと、終了コード以外で終わった理由を返す。
//
// 更新と再起動は、接続先のエンジンが別のエンジンに替わったことまで確かめる。接続先の sshc が
// 0 で終わっても、サービスの外で動いていたエンジンがそのまま残ることがあるためである。
func (a engineAction) run(ctx context.Context, action EngineAction) (bool, error) {
	if action == ActionStop {
		return actionOutcome(a.sshc(ctx, stopArguments))
	}
	before := a.runningEngine(ctx)
	if action == ActionRestart {
		return a.replaceEngine(ctx, before)
	}
	return a.update(ctx, before)
}

// update は、接続先の sshc を更新し、before のエンジンを、入った sshc のバージョンで起動し直す。
//
// sshc update は、新しいバージョンを入れたあとでサービスを起動できないと、0 以外で終わる。
// そこで、終了コードではなく、入っている sshc とエンジンのバージョンが違うかで起動し直すかを決める。
func (a engineAction) update(ctx context.Context, before engineIdentity) (bool, error) {
	updated, err := actionOutcome(a.sshc(ctx, updateArguments))
	if err != nil {
		return false, err
	}
	if a.isReplaced(ctx, before) {
		return updated, nil
	}
	installed := a.installedVersion(ctx)
	if installed == "" && !updated {
		return false, nil
	}
	if before.version != "" && installed == before.version {
		// もとから最新だったか、何も入らなかった。起動し直しても同じバージョンのままである。
		return updated, nil
	}
	return a.replaceEngine(ctx, before)
}

// sshc は、接続先の sshc を arguments で走らせ、出力を操作の記録へ書く。
func (a engineAction) sshc(ctx context.Context, arguments string) (RunResult, error) {
	return a.link.Run(ctx, RunRequest{Command: remoteSSHC(arguments), Limit: actionLimit, Observe: a.log})
}

// runningEngine は、接続先で今動いているエンジンの身元を返す。動いていなければ、空の身元を返す。
func (a engineAction) runningEngine(ctx context.Context) engineIdentity {
	identity, err := readIdentity(ctx, a.host)
	if err != nil {
		return engineIdentity{}
	}
	return identity
}

// isReplaced は、接続先で、before とは別のエンジンが動いているかを返す。handoff のシークレットは
// エンジンが起動するたびに作るので、同じなら同じエンジンである。
func (a engineAction) isReplaced(ctx context.Context, before engineIdentity) bool {
	now := a.runningEngine(ctx)
	return now.secret != "" && now.secret != before.secret
}

// installedVersion は、接続先に入っている sshc のバージョンを返す。読めなければ空を返す。
func (a engineAction) installedVersion(ctx context.Context) string {
	result, err := a.link.Run(ctx, RunRequest{Command: remoteSSHC(versionArguments), Limit: versionLimit})
	if err != nil || result.ExitCode != 0 {
		return ""
	}
	// sshc version は「sshc <バージョン> <OS>/<アーキテクチャ>」を書く。
	fields := strings.Fields(string(result.Stdout))
	if len(fields) < 2 {
		return ""
	}
	return fields[1]
}

// replaceEngine は、接続先のエンジンを起動し直し、before とは別のエンジンに替わったことを確かめる。
func (a engineAction) replaceEngine(ctx context.Context, before engineIdentity) (bool, error) {
	// sshc restart を知らない sshc は、使い方の全文を書いて断る。それを操作の記録に残さないよう、
	// 出力は終了コードを見てから書く。
	result, err := a.link.Run(ctx, RunRequest{Command: remoteSSHC(restartArguments), Limit: actionLimit})
	if err == nil && result.ExitCode == unknownCommandExit {
		result, err = a.sshc(ctx, serviceRestartArguments)
	} else {
		_, _ = a.log.Write(result.Stdout)
		_, _ = a.log.Write(result.Stderr)
	}
	if succeeded, err := actionOutcome(result, err); err != nil || !succeeded {
		return succeeded, err
	}
	if !a.isReplaced(ctx, before) {
		fmt.Fprintln(a.log, engineNotReplacedNotice)
		return false, nil
	}
	return true, nil
}

// goAction は、run を Manager の寿命の中で走らせる。run の ctx は、Manager が閉じると
// 取り消される。閉じていれば走らせず ErrClosed を返す。
func (m *Manager) goAction(run func(ctx context.Context)) error {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	if m.closed {
		return ErrClosed
	}
	// Close は closed にしてから待つので、mutex の中で数えれば、待ち始めたあとに増えない。
	m.actionsRunning.Add(1)
	go func() {
		defer m.actionsRunning.Done()
		run(m.actionContext)
	}()
	return nil
}

// actionOutcome は、接続先の sshc の結果を、成功したかと、終了コード以外で終わった理由にする。
func actionOutcome(result RunResult, err error) (bool, error) {
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return false, ErrActionTimedOut
	case errors.Is(err, context.Canceled):
		// Manager が閉じた。このマシンのエンジンが止まりかけている。
		return false, ErrClosed
	case err != nil:
		return false, err
	case result.ExitCode == notInstalledExit:
		return false, ErrNotInstalled
	}
	return result.ExitCode == 0, nil
}

// ActionLog は、runTarget で最後に始めた操作の経過と、その出力の cursor から limit バイトまでを返す。
func (m *Manager) ActionLog(runTarget string, cursor uint64, limit int) (ActionLogRead, error) {
	if _, err := m.engine(runTarget); err != nil {
		return ActionLogRead{}, err
	}
	log, err := m.actionLog(runTarget)
	if err != nil {
		return ActionLogRead{}, err
	}
	return log.read(cursor, limit)
}

// actionLog は、runTarget の操作の記録を返す。無ければ作る。
func (m *Manager) actionLog(runTarget string) (*actionLog, error) {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	if m.closed {
		return nil, ErrClosed
	}
	log := m.actions[runTarget]
	if log == nil {
		log = &actionLog{}
		m.actions[runTarget] = log
	}
	return log, nil
}
