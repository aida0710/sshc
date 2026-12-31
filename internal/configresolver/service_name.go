package configresolver

import (
	"errors"
	"net"
)

// isServiceName は、name が TCP のサービスの名前かを返す。OpenSSH が Port の名前を引く getservbyname と同じく、この
// マシンのサービスの一覧（/etc/services など）を引く。偽を返すのは、一覧に無いと分かったときだけである。
func isServiceName(name string) bool {
	_, err := net.LookupPort("tcp", name)
	var lookup *net.DNSError
	return !errors.As(err, &lookup) || !lookup.IsNotFound
}
