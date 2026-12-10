//go:build !linux

package main

import "context"

// isInstalledServiceChangingState は、systemd の unit のほかでは尋ねない。
func isInstalledServiceChangingState(context.Context, string) bool {
	return false
}
