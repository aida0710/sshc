//go:build windows

package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/windows"
)

// sshc update と画面からの更新は、install.ps1 を Windows に同梱された PowerShell で動かす。
// 名前だけを渡すと PATH から探すので、PATH の手前に別のユーザーが書けるフォルダがあると、
// そこに置かれた powershell.exe が、更新するユーザーの権限で動く。
func TestWindowsUpdateRunsInstallPs1WithThePowerShellInTheSystemDirectory(t *testing.T) {
	systemDirectory, err := windows.GetSystemDirectory()
	if err != nil {
		t.Fatal(err)
	}
	var ran installationProcess
	installer := updateInstaller{commands: fakeInstallationCommands{
		run: func(_ context.Context, process installationProcess) error {
			ran = process
			return nil
		},
	}}
	if err := installer.runInstallerScript(context.Background(), installerScript{name: "install.ps1", contents: []byte("# install.ps1\n")}); err != nil {
		t.Fatal(err)
	}

	// GetSystemDirectory は system32 を小文字で返すことがあり、Windows のパスは大文字と小文字を区別しない。
	want := filepath.Join(systemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe")
	if !strings.EqualFold(ran.name, want) {
		t.Fatalf("install.ps1 runs through %q, want %q", ran.name, want)
	}
	// パスを組み立て違えても（System32 を二重に付けるなど）通らないよう、実在も確かめる。
	if _, err := os.Stat(ran.name); err != nil {
		t.Fatalf("the PowerShell that runs install.ps1 does not exist: %v", err)
	}
}
