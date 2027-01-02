package vpn

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"sshc/internal/connectionlog"
)

var (
	// ErrRouteFailed は、コンテナがルートを用意できなかったことを表す。
	ErrRouteFailed = errors.New("the vpn route did not come up")
	// ErrContainerForeign は、同じ名前の別用途のコンテナに触れないことを表す。
	ErrContainerForeign = errors.New("a container of that name belongs to something else")
)

const (
	ownerLabel     = "io.sshc.vpn.owner"
	workspaceLabel = "io.sshc.vpn.workspace"
	profileLabel   = "io.sshc.vpn.profile"

	// sharedMountPath は、ホストと共有する場所の、コンテナの中での位置である
	// （container/agent.sh の shared_directory）。
	sharedMountPath = "/run/sshc-vpn-shared"
	// agentRuntimeDirectory は、agent が設定とシークレットを置く tmpfs の、コンテナの中での
	// 位置である（container/agent.sh と connect.sh の runtime）。
	agentRuntimeDirectory = "/run/sshc-vpn"
	// statusFileName は、agent がトンネルの様子を書き出す先である。これが現れる
	// ことが、ルートが使えるようになった合図でもある。
	statusFileName = "status.json"
	// failureFileName は、agent がルートを用意できなかった理由の語を書き出す先である。
	failureFileName = "failure.json"
	// maxStatusBytes は、その様子を読む上限である。壊れたファイルで engine の
	// memory を埋めない。
	maxStatusBytes = 4 << 10

	// readyPollInterval は、トンネルの様子が現れたかを見に行く間隔である。
	readyPollInterval = 200 * time.Millisecond
	// readyTimeout は、トンネルが成立するまで待つ上限である。IKEやDNSの
	// 遅い相手でも、この時間を超えるならユーザーへ理由を見せた方がよい。
	readyTimeout = 45 * time.Second
	// approvalReadyTimeout は、二要素認証をスマートフォンで承認するルートで待つ上限で
	// ある。通知に気づいて、スマートフォンを開いて、承認するまでを見込む。
	approvalReadyTimeout = 2 * time.Minute
	// connectAttemptMargin は、engine が待つのをやめるより先に、コンテナが
	// 自分で諦めるための余裕である。
	//
	// 応えない相手に対して、strongSwan も openconnect も長く粘る。engine が
	// 先に打ち切ると、ユーザーが受け取るのは「成立しませんでした」だけで、
	// どの段階で何を待っていたのかがログに残らない。
	connectAttemptMargin = 10 * time.Second
	// stopTimeout は、コンテナへ止まる時間を与える長さである。
	stopTimeout = 10 * time.Second
	// cleanupTimeout は、呼び出し側が諦めたあとでも、コンテナを片付けきるまで
	// 待つ上限である。docker stop の猶予に余裕を足す。
	cleanupTimeout = stopTimeout + 5*time.Second
	// removeTimeout は、止まったコンテナを消すのを待つ上限である。
	removeTimeout = 5 * time.Second
	// logsTimeout は、片付ける前にコンテナのログを読むのを待つ上限である。docker が
	// 応えないときに、ルートの起動と停止を止めたままにしない。
	logsTimeout = 5 * time.Second
	// inspectTimeout は、止める前にコンテナがこの engine のものかを確かめるのを待つ
	// 上限である。docker が応えないときに、停止を止めたままにしない。
	inspectTimeout = 5 * time.Second
)

// start は、コンテナを一台立ち上げて中継が使えるようになるまでを行う。
//
// report は、いまどこまで進んだかを呼び出し側へ知らせる。初回はイメージの用意
// だけで分単位になることがあり、待っている人が何を待っているか分からない。
func (manager *Manager) start(ctx context.Context, profile Profile, secrets Secrets, report func(StartPhase)) error {
	// 形だけは先に見る。イメージを作ってから断るより、作る前に断る方が早い。
	if err := profile.Validate(); err != nil {
		return err
	}
	if err := profile.ValidateSecrets(secrets); err != nil {
		return err
	}
	chosen := backends[profile.Backend]
	// ソケットのパスの長さは、数分かかりうるイメージの作成より先に確かめる。
	directory := manager.routeDirectory(profile.Name)
	if err := requireSocketPath(directory); err != nil {
		return err
	}
	image, err := manager.ensureImage(ctx, report)
	if err != nil {
		return err
	}
	if err := prepareRouteDirectory(directory); err != nil {
		return err
	}
	report(PhaseContainer)
	name := manager.containerName(profile.Name)
	if device := chosen.device(); device != "" {
		connectionlog.Say(ctx, connectionlog.Detailed, "コンテナ「%s」を起動します（デバイス：%s）。", name, device)
	} else {
		connectionlog.Say(ctx, connectionlog.Detailed, "コンテナ「%s」を起動します。", name)
	}
	arguments := runArguments(containerRun{
		name: name, image: image, profile: profile, owner: manager.owner, workspace: manager.workspace,
		routeDirectory: directory, backend: chosen,
	})
	if _, err := manager.docker.output(ctx, arguments...); err != nil {
		// 取り消されたときも、daemon の側ではコンテナができていることがある。
		manager.stopContainer(ctx, name)
		return runFailure(chosen.device(), err)
	}
	// 二要素認証のコードは 30 秒で変わる。イメージを作る時間を挟まないよう、渡す
	// 直前にこの文書を作る。
	if err := manager.configureContainer(ctx, name, profile, secrets, report); err != nil {
		// 片付けるとコンテナのログも消える。失敗の理由を読めるよう、先に
		// シークレットを伏せて残す。呼び出し側が諦めていても読む。停止で打ち切った起動は
		// 失敗ではないので、失敗のログとしては残さない。
		if stopCauseOf(ctx) == nil {
			logs, cancel := context.WithTimeout(context.WithoutCancel(ctx), logsTimeout)
			kept := manager.containerLogs(logs, name, secrets)
			cancel()
			manager.state(profile.Name).keepFailureLogs(kept)
			// 行はルートの記録に重ねない。sshc vpn logs と画面の「ログ」は、記録と残したログを
			// 並べて見せる。重ねると同じ行が2回並び、記録の上限の行数から前の段階の行を押し出す。
			connectionlog.Say(ctx, connectionlog.Detailed, "コンテナのログ（最後の%d行まで）を保存しました。", maxShownOutputLines)
			showOutputOutsideTheRecord(ctx, connectionlog.Detailed, kept)
		}
		// 呼び出し側が諦めた場合も片付ける。stopContainer は ctx の取り消しに
		// 引きずられない。
		manager.stopContainer(ctx, name)
		return err
	}
	return nil
}

// configureContainer は、起動したコンテナへ設定を渡し、中継が開くまで待つ。
func (manager *Manager) configureContainer(
	ctx context.Context, name string, profile Profile, secrets Secrets, report func(StartPhase),
) error {
	if err := sleepContext(ctx, secondFactorWait(profile, secrets, manager.now())); err != nil {
		return err
	}
	document, err := newAgentDocument(profile, secrets, manager.now())
	if err != nil {
		return err
	}
	if err := manager.sendDocument(ctx, name, document); err != nil {
		return err
	}
	phase := tunnelPhase(profile)
	report(phase)
	if notice := phase.Notice(); notice != "" {
		connectionlog.Say(ctx, connectionlog.Notice, "%s", notice)
	}
	connectionlog.Say(ctx, connectionlog.Detailed, "設定を渡しました。VPNの接続を待っています（上限：%s）。", tunnelReadyTimeout(profile))
	return manager.waitForTunnel(ctx, name, profile)
}

// runFailure は、docker run の失敗を理由へ直す。
//
// トンネルのデバイスがあるかは、ホストでは確かめない。macOS と Windows では、
// デバイスは Docker の VM の中にあり、ホストには無い。docker run がデバイスを
// 渡せなかったことから判断する。
func runFailure(device string, err error) error {
	if strings.Contains(err.Error(), "custom device") {
		return fmt.Errorf("%w: %s: %w", ErrTunnelDevice, device, err)
	}
	return fmt.Errorf("%w: %w", ErrRouteFailed, err)
}

// sleepContext は、ctx が終わるまでのあいだ、長くても wait だけ待つ。
func sleepContext(ctx context.Context, wait time.Duration) error {
	if wait <= 0 {
		return nil
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

// containerRun は、コンテナひとつを起動するために決まっているものである。
type containerRun struct {
	name           string
	image          string
	profile        Profile
	owner          int
	workspace      string
	routeDirectory string
	// backend は、デバイスと権限を決める。
	backend backend
}

// runArguments は、コンテナを起動する引数である。
//
// --privileged と --network host は使わない。渡す権限は backend が要るもの、渡す
// デバイスはトンネルのものだけである（要らない backend には渡さない）。シークレットは引数に
// 載せない。
func runArguments(run containerRun) []string {
	arguments := []string{
		"run", "--detach", "--name", run.name,
		"--label", ownerLabel + "=" + strconv.Itoa(run.owner),
		"--label", workspaceLabel + "=" + run.workspace,
		"--label", profileLabel + "=" + run.profile.Name,
		"--network", "bridge",
		"--security-opt", "no-new-privileges:true",
		"--restart", "no",
		// イメージはこの sshc が作ったものだけを使う。無ければ Docker Hub へ取りに行かず
		// 失敗させる（docker.io/library/sshc-vpn は sshc のイメージではない）。
		"--pull", "never",
		// PID 1 を tini にする。sh を PID 1 にすると SIGTERM が既定で無視され、
		// docker stop は猶予を待ち切ってから SIGKILL で終わらせる。agent が
		// 合図を受けて、VPNサーバーへ切断を伝えられない。
		"--init",
		// 設定とシークレットが触れるのはこのtmpfsだけである。コンテナを止めれば消える。
		"--tmpfs", agentRuntimeDirectory + ":rw,nosuid,nodev,size=8m,mode=700",
		"--volume", run.routeDirectory + ":" + sharedMountPath,
		// ログの仕組みを明示する。Docker Desktop の既定は圧縮付きの local で、
		// max-file=1 と組み合わせるとコンテナの起動そのものを断る。json-file なら
		// どの Docker でも「1MiB まで、ファイル1つ」の意味になる。
		"--log-driver", "json-file",
		"--log-opt", "max-size=1m", "--log-opt", "max-file=1",
	}
	// デバイスを要らない backend（ikev2）には何も渡さない。
	if device := run.backend.device(); device != "" {
		arguments = append(arguments, "--device", device)
	}
	arguments = append(arguments, run.backend.capabilities()...)
	return append(arguments, run.image)
}

// sendDocument は、設定とシークレットを標準入力でコンテナへ渡す。
//
// 書き途中の文書をagentが読まないよう、別の名前へ書いてから置き換える。
func (manager *Manager) sendDocument(ctx context.Context, name, document string) error {
	const script = "umask 077; cat > " + agentRuntimeDirectory + "/profile.pending" +
		" && mv " + agentRuntimeDirectory + "/profile.pending " + agentRuntimeDirectory + "/profile.json"
	if _, err := manager.docker.outputWithInput(ctx, document, "exec", "-i", name, "sh", "-c", script); err != nil {
		return fmt.Errorf("%w: %w", ErrRouteFailed, err)
	}
	return nil
}

// waitForTunnel は、agent がトンネルの様子を書き出すまで待つ。
//
// 様子が現れることが、トンネルとDNSまで用意できた合図である。コンテナが先に
// 終わったら、agent が書いた理由の語を返す。生のログは返さない。IP アドレスや
// パスを含み、ユーザーへそのまま見せる形ではないからである。
func (manager *Manager) waitForTunnel(ctx context.Context, name string, profile Profile) error {
	path := filepath.Join(manager.routeDirectory(profile.Name), statusFileName)
	deadline := manager.now().Add(tunnelReadyTimeout(profile))
	for {
		if _, err := os.Stat(path); err == nil {
			return nil
		}
		// readyPollInterval ごとに確かめるので、1回ずつは接続ログに書かない。
		running, err := manager.containerRunning(connectionlog.Muted(ctx), name)
		if err != nil {
			return err
		}
		if !running {
			return manager.routeFailure(profile.Name, FailureUnknown)
		}
		if manager.now().After(deadline) {
			return manager.routeFailure(profile.Name, FailureTimeout)
		}
		if err := sleepContext(ctx, readyPollInterval); err != nil {
			return err
		}
	}
}

// maxFailureBytes は、失敗の理由を読む上限である。
const maxFailureBytes = 1 << 10

// routeFailure は、agent が書いた理由の語を読み、読めなければ fallback を使う。
func (manager *Manager) routeFailure(profileName string, fallback FailureReason) error {
	failure := &RouteFailure{Profile: profileName, Reason: fallback}
	contents, err := manager.readRouteFile(profileName, failureFileName, maxFailureBytes)
	if err != nil {
		return failure
	}
	var written struct {
		Reason FailureReason `json:"reason"`
	}
	if json.Unmarshal(contents, &written) == nil && knownFailureReasons[written.Reason] {
		failure.Reason = written.Reason
	}
	return failure
}

// tunnelPhase は、トンネルを待っているあいだ、何を待っているかを表す。
//
// 承認を待つルートでは、待っている相手はVPNサーバーではなく人である。「トンネルを
// 待っています」とだけ出ていると、ユーザーはスマートフォンを確認しない。
func tunnelPhase(profile Profile) StartPhase {
	if profile.WaitsForApproval() {
		return PhaseApproval
	}
	return PhaseTunnel
}

// agentAttempt は、コンテナが相手を待つ長さである。engine が待つ長さから余裕を引いて
// 決める。二つが離れると、失敗の理由が残らなくなる。engine は設定を渡し終えてから、
// agent は設定を受け取ってから数えるので、数え始めのずれ（agent が設定を見に行く
// 1秒ほど）は余裕の中に収まる。
func agentAttempt(profile Profile) time.Duration {
	return tunnelReadyTimeout(profile) - connectAttemptMargin
}

// tunnelReadyTimeout は、このルートができるのを待つ長さである。
//
// 人がスマートフォンで承認するルートは、自動で進むルートより長くかかる。同じ長さで打ち
// 切ると、承認する前に停止してしまう。
func tunnelReadyTimeout(profile Profile) time.Duration {
	if profile.WaitsForApproval() {
		return approvalReadyTimeout
	}
	return readyTimeout
}

// inspectContainer は、コンテナ name について、format で選んだ項目を読む。コンテナが
// 無ければ present を false にする。Docker が動いていなければ ErrDockerNotRunning を返す。
func (manager *Manager) inspectContainer(ctx context.Context, name, format string) (output string, present bool, err error) {
	output, present, err = manager.docker.probe(ctx, "コンテナ", "container", "inspect", "--format", format, name)
	if err != nil {
		return "", false, manager.docker.explainStoppedDaemon(ctx, err)
	}
	return output, present, nil
}

// containerRunning は、コンテナが動いているかを返す。コンテナが無ければ false
// を返し、docker そのものの失敗は失敗として返す。
func (manager *Manager) containerRunning(ctx context.Context, name string) (bool, error) {
	output, present, err := manager.inspectContainer(ctx, name, "{{.State.Running}}")
	if err != nil || !present {
		return false, err
	}
	return strings.TrimSpace(output) == "true", nil
}

// maxLogBytes は、見せるログの長さの上限である。API の VPNLogs.lines と同じ値に
// する。超えると、画面が応答ごと受け取れない。
const maxLogBytes = 64 << 10

// containerLogs は、ユーザーへ見せられる形で直近のログを返す。docker logs が途中で失敗
// しても、それまでに読めた行を返す。
//
// 失敗の文にはログの行が入るので、接続ログへはそのまま書かない。行はシークレットを
// 伏せてから返し、接続ログには失敗の理由だけを書く。
func (manager *Manager) containerLogs(ctx context.Context, name string, secrets Secrets) string {
	output, err := manager.docker.combined(ctx, "logs", "--tail", strconv.Itoa(maxShownOutputLines), name)
	var failure *dockerFailure
	if errors.As(err, &failure) {
		connectionlog.Say(ctx, connectionlog.Full, "コンテナのログを最後まで読み込めませんでした（%v）。", failure.cause)
		output = failure.output
	}
	return lastBytes(redactLogs(strings.TrimSpace(output), secrets), maxLogBytes)
}

// lastBytes は、text の末尾の limit バイト以内を、文字の途中で切らずに返す。
// ログは新しい行ほど知りたいことに近い。
func lastBytes(text string, limit int) string {
	if len(text) <= limit {
		return text
	}
	cut := len(text) - limit
	for cut < len(text) && !utf8.RuneStart(text[cut]) {
		cut++
	}
	return text[cut:]
}

// stopContainer は、コンテナを止めて消す。止められなくても消しに行く。残った
// コンテナの方が害が大きい。
//
// 呼び出し側の ctx が取り消されていても片付けきる。起動を途中でやめたときに
// 呼ばれるので、ctx をそのまま使うと docker を一度も呼べずに終わる。
func (manager *Manager) stopContainer(ctx context.Context, name string) {
	detached := context.WithoutCancel(ctx)
	stopping, cancelStop := context.WithTimeout(detached, cleanupTimeout)
	_, stopErr := manager.docker.output(stopping, "stop", "--time", strconv.Itoa(int(stopTimeout/time.Second)), name)
	cancelStop()
	// 止めるのに上限を使い切っても、消すのには別の上限を使う。同じ ctx を使うと、
	// 期限切れのまま docker rm を呼んで、コンテナが残る。
	removing, cancelRemove := context.WithTimeout(detached, removeTimeout)
	defer cancelRemove()
	if stopErr != nil {
		_, _ = manager.docker.output(removing, "rm", "--force", name)
		return
	}
	_, _ = manager.docker.output(removing, "rm", name)
}

// requireOurContainer は、その名前のコンテナが本当にこのengineのものかを確かめる。
//
// コンテナ名はプロファイル名の識別子から作るので、どのプロファイルのものかはラベルで
// 確かめる。ラベルの値は空白を含みうるので、区切らずに JSON で読む。
func (manager *Manager) requireOurContainer(ctx context.Context, name, profileName string) (bool, error) {
	output, present, err := manager.inspectContainer(ctx, name, "{{json .Config.Labels}}")
	if err != nil || !present {
		return false, err
	}
	var labels map[string]string
	if err := json.Unmarshal([]byte(strings.TrimSpace(output)), &labels); err != nil ||
		labels[ownerLabel] != strconv.Itoa(manager.owner) || labels[profileLabel] != profileName ||
		labels[workspaceLabel] != manager.workspace {
		return false, fmt.Errorf("%w: %s", ErrContainerForeign, name)
	}
	return true, nil
}
