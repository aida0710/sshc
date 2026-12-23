package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"runtime"
)

// errEngineNotResponding は、handoff の port で接続は受け付けたが、上限までに
// 応答が無かったことを表す。止めた（Ctrl+Z）か固まった engine であることが多い。
// ただ、たいていは証明の段で上限を超えるので、相手が sshc だとはまだ言えない。
// 「動いていない」と案内すると、ユーザーが打つ `sshc engine` はロックに阻まれ、
// 原因に辿り着けない。fg は Unix のターミナルで止めた場合だけ、`sshc service install`
// は service（systemd・launchd）で動かしている場合だけに当てはまるので、条件を付けて
// 案内する。
var errEngineNotResponding = errors.New(engineNotRespondingAdvice(runtime.GOOS))

func engineNotRespondingAdvice(goos string) string {
	advice := "the process at the engine address did not respond"
	if goos == "linux" || goos == "darwin" {
		advice += "; if you suspended sshc engine with Ctrl+Z, resume it with fg; if the sshc service runs it, restart it with sshc service install"
	}
	if goos == "windows" {
		advice += "; if the sshc service runs it, use sshc service status to inspect it and sshc service restart to restart it"
	}
	return advice
}

// explainEngineUnreachable は、engine に届かなかった err を、ユーザーが次にする
// ことで分けた誤りに直す。
//
//   - 取り消し（Ctrl-C）は errInterrupted にする。
//   - 上限までに応答が無ければ errEngineNotResponding にする。
//   - handoff が無い、または port で誰も受け付けていなければ engineNotRunning にする。
//   - 版の不一致、証明の失敗、identity の不一致、不正な応答は、それぞれの案内のまま返す。
func explainEngineUnreachable(ctx context.Context, err error) error {
	var startupFailure *engineExitedError
	switch {
	case errors.Is(err, context.Canceled) || errors.Is(ctx.Err(), context.Canceled):
		return errInterrupted
	case errors.As(err, &startupFailure):
		return err
	case errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded):
		return errEngineNotResponding
	case isEngineNotRunning(err):
		return err
	case isTransportProblem(err):
		return engineNotRunning{cause: err}
	default:
		return err
	}
}

// engineUnreachable は、コマンドの要求を送る前に、engine に届かなかったことを表す。どのコマンドでも、sshc status と
// 同じ文（explainEngineUnreachable）で伝える。要求を送ったあとの失敗には使わない。
type engineUnreachable struct {
	explained error
	cause     error
}

func (e engineUnreachable) Error() string { return e.explained.Error() }

// Unwrap は、案内と元の失敗の両方を返す。--json の種別は、動いていないなら案内から、ほかは元の失敗から決まる。
func (e engineUnreachable) Unwrap() []error { return []error{e.explained, e.cause} }

// asEngineUnreachable は、engine に届かなかった err に案内を付ける。取り消しは、呼び出し側の言い方に任せるので
// そのまま返す。
func asEngineUnreachable(ctx context.Context, err error) error {
	explained := explainEngineUnreachable(ctx, err)
	if errors.Is(explained, errInterrupted) {
		return err
	}
	return engineUnreachable{explained: explained, cause: err}
}

func isEngineNotRunning(err error) bool {
	var notRunning engineNotRunning
	return errors.As(err, &notRunning)
}

func isTransportProblem(err error) bool {
	var problem engineProblem
	return errors.As(err, &problem) && problem.Code == transportErrorCode
}

// reportEngineUnreachable は、engine に届かなかった err を explainEngineUnreachable で
// 分けて、終了コードを返す。取り消しは何も出さずに 130、それ以外は理由を標準エラー
// 出力へ出して 1 を返す。
func reportEngineUnreachable(ctx context.Context, err error, stderr io.Writer) int {
	explained := explainEngineUnreachable(ctx, err)
	if errors.Is(explained, errInterrupted) {
		return exitInterrupted
	}
	fmt.Fprintf(stderr, "sshc: %v\n", explained)
	return exitFailure
}
