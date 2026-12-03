//go:build darwin || freebsd

package keys

import (
	"net"

	"golang.org/x/sys/unix"
)

// agentSocketOwner は、開いた unix ソケットの相手が listen したときの uid を返す。
//
// macOS と FreeBSD は LOCAL_PEERCRED で読む。値はカーネルが記録したもので、相手は偽れない。
func agentSocketOwner(conn *net.UnixConn) (int, error) {
	return readSocketPeer(conn, func(fd int) (int, error) {
		credentials, err := unix.GetsockoptXucred(fd, unix.SOL_LOCAL, unix.LOCAL_PEERCRED)
		if err != nil {
			return 0, err
		}
		return int(credentials.Uid), nil
	})
}
