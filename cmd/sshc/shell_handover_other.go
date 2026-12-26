//go:build !linux

package main

import (
	"log/slog"

	"sshc/internal/app"
)

// newShellHandover は、サービスの管理ツールが PTY を預からない OS では nil を返す。
func newShellHandover(*slog.Logger) app.ShellHandover { return nil }
