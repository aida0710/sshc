//go:build windows

package sshclient_test

import "testing"

// Windows の IdentityAgent は named pipe の名前を書く。ファイルのパスとして展開しても、名前を変えずに宛先にする。
func TestIdentityAgentNamesAPipeOnWindows(t *testing.T) {
	const pipe = `\\.\pipe\pelican-agent`
	for _, written := range []string{pipe, `//./pipe/pelican-agent`} {
		if got := identityAgentWritten(t, written); got.Disabled || got.Address != pipe {
			t.Errorf("IdentityAgent %s = %#v, want the pipe %s", written, got, pipe)
		}
	}
}
