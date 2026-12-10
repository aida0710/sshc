//go:build linux

package main

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
)

// startEngineUnderInstalledService は、この導入を指す sshc.service が登録されていれば、unit を起動して
// engine の準備を待つ。
//
// サービスを登録したマシンで engine をサービスの外に起動すると、engine.lock を先に取り、unit の engine は
// 起動のたびに落ち続ける。sshc update も、サービスの外の engine を入れ替えない。そこで、engine を起動する
// 入口は、登録されたサービスがあればサービスを起動する。
//
// 定義が以前のバージョンの形なら、今の形に書き直してから起動する。
//
// 登録が無い、手書きの定義、別の実行ファイルを指す定義、サービスに登録できない実行ファイル（開発用の
// ビルドなど）のときは、何もせず false を返す。定義ファイルが無いマシンでは、実行ファイルの管理元も
// systemctl も調べない。
func startEngineUnderInstalledService(ctx context.Context, home string) (bool, error) {
	if !isServiceDefinitionInstalled(home) {
		return false, nil
	}
	executable, err := managedServiceExecutable(ctx)
	if err != nil {
		return false, nil
	}
	return startInstalledService(ctx, home, executable)
}

// startInstalledService は、定義が executable を指す sshc.service を起動して、engine の準備を待つ。
// 定義が無いか executable を指していなければ、何もせず false を返す。
func startInstalledService(ctx context.Context, home, executable string) (bool, error) {
	if !isServiceDefinitionInstalled(home) {
		return false, nil
	}
	manager := newServiceManagerWithoutTool(filepath.Clean(home))
	definition := manager.definitionFile()
	matches, err := definition.matches(executable)
	if err != nil {
		return false, nil
	}
	if !matches {
		registered, err := definition.registers(executable)
		if err != nil || !registered {
			return false, nil
		}
	}
	if err := manager.resolveTool(); err != nil {
		return false, err
	}
	if _, err := manager.isChangingState(ctx); err != nil {
		return false, fmt.Errorf("%w: %v", errUserSystemdUnreachable, err)
	}
	// これまでのバックグラウンド起動と同じ長さだけ、engine の準備を待つ。
	manager.waitReady = waitForServiceReadyWithin(backgroundReadyTimeout)
	if matches {
		return manager.StartStopped(ctx, executable)
	}
	// 以前のバージョンの形の定義は、今の形に書き直してから起動する。
	if err := manager.Install(ctx, executable); err != nil {
		return false, err
	}
	return true, nil
}

// errUserSystemdUnreachable は、sshc.service が登録されているのに、このシェルからユーザーの systemd に
// 届かないことを表す。su や cron のように、ログインのセッションの外で走らせたときに起きる。サービスの外で
// 起動すると、あとでサービスが起動したときに engine.lock を取り合うので、起動せずに断る。
var errUserSystemdUnreachable = errors.New("the sshc service is installed, but this shell cannot reach the user's systemd; run sshc from a login session, or run sshc engine to use this terminal")

// isServiceDefinitionInstalled は、home に sshc.service の定義ファイルがあるかを返す。読めない定義は
// 無いものとして扱う。
func isServiceDefinitionInstalled(home string) bool {
	if !filepath.IsAbs(home) {
		return false
	}
	snapshot, err := newServiceManagerWithoutTool(filepath.Clean(home)).definitionFile().readSnapshot()
	return err == nil && snapshot.state != serviceAbsent
}
