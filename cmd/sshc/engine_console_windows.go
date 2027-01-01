//go:build windows

package main

import (
	"os"

	"golang.org/x/sys/windows"
)

var (
	freeEngineConsole     = windows.NewLazySystemDLL("kernel32.dll").NewProc("FreeConsole")
	setConsoleCtrlHandler = windows.NewLazySystemDLL("kernel32.dll").NewProc("SetConsoleCtrlHandler")
)

func releaseEngineConsole() error {
	// FreeConsole also succeeds when a detached process has no console.
	success, _, err := freeEngineConsole.Call()
	if success == 0 {
		return err
	}
	return nil
}

// stopIgnoringInterrupts は、エンジンのプロセスが受け継いだ「Ctrl+C を無視する」属性を外す。
//
// sshc が裏で起動するプロセスは CREATE_NEW_PROCESS_GROUP（process_detach_windows.go）で始まり、
// Windows はそのプロセスにこの属性を付ける。属性は子にも継がれるので、残すと、ローカルシェルで
// 動かしているプログラムを Ctrl+C で止められない。起動の側でフラグを外しても足りない。更新では、
// 前のバージョンの sshc がフラグを付けて起動したプロセスが、新しいエンジンを起動する。
func stopIgnoringInterrupts() error {
	// ハンドラーに NULL を渡す呼び出しは、この属性だけを変える。Go のランタイムのハンドラーは残る。
	const noHandler, ignoreCtrlC = 0, 0
	success, _, err := setConsoleCtrlHandler.Call(noHandler, ignoreCtrlC)
	if success == 0 {
		return err
	}
	return nil
}

func redirectEngineOutput(output *os.File) (func(), error) {
	stdout, _ := windows.GetStdHandle(windows.STD_OUTPUT_HANDLE)
	stderr, _ := windows.GetStdHandle(windows.STD_ERROR_HANDLE)
	restore := func() {
		_ = windows.SetStdHandle(windows.STD_OUTPUT_HANDLE, stdout)
		_ = windows.SetStdHandle(windows.STD_ERROR_HANDLE, stderr)
	}
	if err := windows.SetStdHandle(windows.STD_OUTPUT_HANDLE, windows.Handle(output.Fd())); err != nil {
		return nil, err
	}
	if err := windows.SetStdHandle(windows.STD_ERROR_HANDLE, windows.Handle(output.Fd())); err != nil {
		restore()
		return nil, err
	}
	restoreGo := replaceGoEngineOutput(output)
	return func() { restoreGo(); restore() }, nil
}
