//go:build linux

package keys

import (
	"net"

	"golang.org/x/sys/unix"
)

// agentSocketOwner は、開いた unix ソケットの相手が listen したときの uid を返す。
//
// Linux と Android は SO_PEERCRED で読む。値はカーネルが記録したもので、相手は偽れない。
func agentSocketOwner(conn *net.UnixConn) (int, error) {
	return readSocketPeer(conn, func(fd int) (int, error) {
		credentials, err := unix.GetsockoptUcred(fd, unix.SOL_SOCKET, unix.SO_PEERCRED)
		if err != nil {
			return 0, err
		}
		return int(credentials.Uid), nil
	})
}
