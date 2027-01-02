package main

import (
	"context"
	"errors"
	"io/fs"
	"os"
)

// replacedByHomebrew は、sshc エンジンが動かしている executable が Homebrew の入れた sshc で、Homebrew が今入れている
// sshc はそれと別のファイルかを返す。ターミナルで brew upgrade を実行しても、sshc エンジンは起動し直すまで、更新前の
// 実行ファイルで動き続ける。更新前の keg は、brew が片付けて無いことも、HOMEBREW_NO_INSTALL_CLEANUP で残っている
// こともある。
//
// Homebrew が sshc を入れていると確かめられないときは false を返す。再起動しても直らない状態で、再起動を案内しない
// ためである。
func replacedByHomebrew(ctx context.Context, executable string, commands installationCommands) bool {
	brew, installedByHomebrew := homebrewForExecutable(executable)
	if !installedByHomebrew {
		return false
	}
	installedPath, err := homebrewFormulaExecutable(ctx, brew, commands)
	if err != nil {
		return false
	}
	installed, err := os.Stat(installedPath)
	if err != nil {
		return false
	}
	running, err := os.Stat(executable)
	if errors.Is(err, fs.ErrNotExist) {
		return true
	}
	return err == nil && !os.SameFile(installed, running)
}
