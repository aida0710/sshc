package shellhandover

import (
	"errors"
	"net"
	"time"

	"golang.org/x/sys/unix"
)

// notifyLimit は、知らせを1つ送るのを待つ上限である。systemd が受け取らないあいだ、セッションを閉じる処理を止めない。
const notifyLimit = time.Second

var errNoNotificationSocket = errors.New("systemd gave the service no notification socket")

// serviceNotifier は、systemd にサービスの知らせを送る（sd_notify(3)）。答えは返らない。nil は、送る先が無いことを表す。
type serviceNotifier struct {
	connection *net.UnixConn
}

func newServiceNotifier(socket string) (*serviceNotifier, error) {
	if socket == "" {
		return nil, errNoNotificationSocket
	}
	// 先頭が @ のソケット（abstract）は、net が読み替える。
	connection, err := net.DialUnix("unixgram", nil, &net.UnixAddr{Name: socket, Net: "unixgram"})
	if err != nil {
		return nil, err
	}
	return &serviceNotifier{connection: connection}, nil
}

// store は、fd の写しを name という名前で預ける。
func (n *serviceNotifier) store(name string, fd int) error {
	return n.send("FDSTORE=1\nFDNAME="+name, unix.UnixRights(fd))
}

// remove は、name という名前で預けた fd を捨てさせる。
func (n *serviceNotifier) remove(name string) error {
	return n.send("FDSTOREREMOVE=1\nFDNAME="+name, nil)
}

func (n *serviceNotifier) send(message string, rights []byte) error {
	if n == nil {
		return errNoNotificationSocket
	}
	if err := n.connection.SetWriteDeadline(time.Now().Add(notifyLimit)); err != nil {
		return err
	}
	// net の WriteMsgUnix は、送る先を決めたデータグラムのソケットを断るので、sendmsg を直接呼ぶ。
	raw, err := n.connection.SyscallConn()
	if err != nil {
		return err
	}
	var sendErr error
	err = raw.Write(func(fd uintptr) bool {
		sendErr = unix.Sendmsg(int(fd), []byte(message), rights, nil, unix.MSG_NOSIGNAL)
		return !errors.Is(sendErr, unix.EAGAIN)
	})
	return errors.Join(err, sendErr)
}
