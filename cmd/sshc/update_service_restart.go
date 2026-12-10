package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
)

// updateServiceRestartEnvironment は、`update --yes` を、更新のあとのサービスの再起動だけを行う入口に
// 切り替える。値は、サービスに登録する実行ファイルのパスである。
const updateServiceRestartEnvironment = "SSHC_UPDATE_SERVICE_RESTART"

// updateServiceNotRestartedExit は、再起動するサービスが無かったときに、この入口が返す終了コードで
// ある。失敗（exitFailure）と見分けるための、この入口だけの値である。
const updateServiceNotRestartedExit = 3

// restartServiceWithInstalledExecutable は、サービスの再起動を、入れたばかりの executable に任せる。
//
// sshc update を実行しているのは、更新する前のバイナリである。新しいバージョンが書くサービスの定義の
// 形も、再起動の手順の直しも知らない。入れたバイナリに任せれば、どちらもその更新から使われる。
func restartServiceWithInstalledExecutable(commands installationCommands) func(context.Context, string) (bool, error) {
	return func(ctx context.Context, executable string) (bool, error) {
		var problem bytes.Buffer
		err := commands.Run(ctx, installationProcess{
			name: executable, args: []string{"update", "--yes"},
			environment: replaceEnvironment(os.Environ(), map[string]string{updateServiceRestartEnvironment: executable}),
			stdout:      io.Discard, stderr: &problem,
		})
		var exited interface{ ExitCode() int }
		switch {
		case err == nil:
			return true, nil
		case errors.As(err, &exited) && exited.ExitCode() == updateServiceNotRestartedExit:
			return false, nil
		case strings.TrimSpace(problem.String()) != "":
			return false, errors.New(strings.TrimSpace(problem.String()))
		default:
			return false, err
		}
	}
}

// runUpdateServiceRestart は、executable を登録したサービスを再起動し、結果を終了コードで返す。
// 失敗の理由は stderr に 1 行で書く。呼び出したのは更新する前の sshc update で、文に組み込んで出す。
func runUpdateServiceRestart(ctx context.Context, executable string, stderr io.Writer) int {
	restarted, err := restartManagedServiceAfterUpdate(ctx, executable)
	switch {
	case err != nil:
		fmt.Fprintln(stderr, err)
		return exitFailure
	case !restarted:
		return updateServiceNotRestartedExit
	}
	return 0
}
