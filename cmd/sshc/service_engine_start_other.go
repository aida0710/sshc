//go:build !linux

package main

import "context"

// startEngineUnderInstalledService は、systemd のほかでは何もしない。Windows のタスクは engine を
// 見張らないので、タスクの外で起動した engine と取り合わない。
func startEngineUnderInstalledService(context.Context, string) (bool, error) {
	return false, nil
}

// startInstalledService は、systemd のほかでは何もしない。
func startInstalledService(context.Context, string, string) (bool, error) {
	return false, nil
}
