//go:build linux || darwin || freebsd

package keys

import (
	"net"
	"os"
	"testing"
)

// 本物の相手の読み方で、このプロセスが listen したソケットの持ち主はこのユーザーと読める。
// 読めなければ、自分の agent まで開けなくなる。
func TestTheOwnerOfAnAgentSocketListenedByThisProcessIsThisUser(t *testing.T) {
	t.Parallel()
	socket, _ := listenAgent(t)
	conn, err := net.Dial("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	owner, err := agentSocketOwner(conn.(*net.UnixConn))
	if err != nil {
		t.Fatalf("agentSocketOwner = %v", err)
	}
	if owner != os.Getuid() {
		t.Fatalf("agentSocketOwner = %d, want this user %d", owner, os.Getuid())
	}
}
