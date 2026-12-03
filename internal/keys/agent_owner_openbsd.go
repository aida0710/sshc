//go:build openbsd

package keys

import "net"

// agentSocketOwner は、OpenBSD では相手を読まず、確かめずに開くことを返す。
//
// OpenBSD のカーネルは相手の uid を SO_PEERCRED で答えるが、x/sys はその値の読み方を持たない。
// 確かめられないからと断ると、配布している OpenBSD 版の sshc から、ssh -A で転送された agent を
// 含めて agent を使えなくなる。OpenSSH の ssh も相手を確かめずに agent を使うので、それに合わせる。
func agentSocketOwner(*net.UnixConn) (int, error) {
	return 0, errAgentOwnerNotChecked
}
