//go:build windows

package main

import (
	"errors"

	"sshc/internal/platform"
	trusted "sshc/internal/platform/windows"
)

// installerPowerShellPath は、install.ps1 を動かす Windows PowerShell の絶対パスを返す。
//
// 名前だけを渡すと、exec は PATH から探す。PATH の手前に別のユーザーが書けるフォルダが
// あると、そこに置かれた powershell.exe が、更新するユーザーの権限で動く。Windows の
// フォルダは、ターミナルの Windows PowerShell と同じく、環境変数ではなく Windows 自身に尋ねる。
func installerPowerShellPath() (string, error) {
	windowsDirectory, ok := platform.WindowsDirectory()
	if !ok {
		return "", errors.New("the Windows directory is unknown, so there is no trusted PowerShell to run install.ps1")
	}
	return trusted.WindowsPowerShellPath(windowsDirectory), nil
}
