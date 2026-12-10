package main

import (
	"context"
	"io"
	"net/http"
	"os"
)

// userPaths は、1 回の呼び出しが使うユーザーの home と、そこから解決した sshc の
// state directory である。state directory は app.StateDir で一度だけ解決し、
// engine lock・handoff の読み書きがどれも同じ答えを使うようにする。
type userPaths struct {
	home     string
	stateDir string
}

// commandEnvironment は、engine と話す短命な command が共有する周辺である:
// handoff の置き場、engine への HTTP client、標準入出力、password を画面に出さずに
// 読むターミナル、変更を進めてよいかの確認。
type commandEnvironment struct {
	// home はSSH設定とサービス定義の保存先。
	home     string
	stateDir string
	client   *http.Client
	stdin    *os.File
	stdout   io.Writer
	stderr   io.Writer
	terminal passwordTerminal
	// confirm は、変更を進めてよいかをユーザーに尋ねる。sftp だけが使う。
	confirm actionConfirmer
	// serviceManager は、home に登録されたサービスの manager を返す。nil なら、サービスの状態を見ない。
	serviceManager func(string) (engineServiceManager, error)
	// isServiceChangingState は、登録されたサービスが停止か起動の途中かを返す。nil なら尋ねない。
	isServiceChangingState func(context.Context) bool
	// startUnderService は、登録されたサービスで engine を起動して準備を待つ。サービスで起動しない
	// マシンでは false を返す。nil なら試さない。
	startUnderService func(context.Context) (bool, error)
}

func systemCommandEnvironment(paths userPaths, client *http.Client) commandEnvironment {
	return commandEnvironment{
		home: paths.home, stateDir: paths.stateDir, client: client,
		stdin: os.Stdin, stdout: os.Stdout, stderr: os.Stderr, terminal: systemPasswordTerminal{},
		confirm:        systemActionConfirmer,
		serviceManager: newPlatformServiceManager,
		isServiceChangingState: func(ctx context.Context) bool {
			return isInstalledServiceChangingState(ctx, paths.home)
		},
		startUnderService: func(ctx context.Context) (bool, error) {
			return startEngineUnderInstalledService(ctx, paths.home)
		},
	}
}
