//go:build linux

package main

import (
	"context"
	"path/filepath"
)

// isInstalledServiceChangingState は、登録された sshc.service が停止か起動の途中かを返す。
//
// 途中の unit は、このあと systemd が engine を起動するか、残った子プロセスを止め終える。止め終える
// までは TimeoutStopSec（既定は 90 秒）かかることがある。その間にサービスの外で engine を起動すると
// engine.lock を先に取り、unit の engine は起動のたびに落ち続ける。
//
// 分からないとき（定義が読めない、systemctl が無い、ユーザーの systemd に届かない）は false を返す。
// 途中だと確かめられたときだけ、起動を控えるためである。定義ファイルが無いマシンでは systemctl を
// 探さない。手書きの unit も同じ名前で engine を動かすので、sshc が書いた定義かは問わない。
func isInstalledServiceChangingState(ctx context.Context, home string) bool {
	if !filepath.IsAbs(home) {
		return false
	}
	manager := newServiceManagerWithoutTool(filepath.Clean(home))
	snapshot, err := manager.definitionFile().readSnapshot()
	if err != nil || snapshot.state == serviceAbsent {
		return false
	}
	if err := manager.resolveTool(); err != nil {
		return false
	}
	serviceCtx, cancel := context.WithTimeout(ctx, connectTimeout)
	defer cancel()
	changing, err := manager.isChangingState(serviceCtx)
	return err == nil && changing
}
