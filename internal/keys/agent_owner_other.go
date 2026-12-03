//go:build unix && !linux && !darwin && !freebsd && !openbsd

package keys

import (
	"errors"
	"net"
)

// errAgentOwnerUnknown は、この OS では agent のソケットの相手を読めないことを表す。
var errAgentOwnerUnknown = errors.New("this operating system does not report the owner of a unix socket peer")

// agentSocketOwner は、相手を読めないことを返す。
//
// x/sys が相手の資格を読む手段を持たない OS（NetBSD など。どれも配布していない）では、
// 確かめられない相手に復号済みの鍵を渡さないよう、agent を開けないものとして扱う。
func agentSocketOwner(*net.UnixConn) (int, error) {
	return 0, errAgentOwnerUnknown
}
