// Package silentpeer は、テストが接続の途中で相手を応答しなくするための net.Conn である。
//
// 応答しない相手（電源が切れた、途中の機器が黙って捨てるようになった）は、接続を閉じずに黙る。サーバーを止めると
// 接続が閉じて別の失敗になるので、こちら側の輸送だけを黙らせる。
package silentpeer

import (
	"net"
	"sync"
)

// sendBuffer は、黙ったあとに書けるバイトの数である。OS の送信バッファと同じく、ここまでは相手が読まなくても
// 書け、超えると Close まで止まる。
const sendBuffer = 16 << 10

// Conn は、Silence のあと、何も届かず、書いたものも相手に届かなくなる接続である。
type Conn struct {
	net.Conn

	silent      chan struct{}
	silenceOnce sync.Once
	closed      chan struct{}
	closeOnce   sync.Once
	stuck       chan struct{}
	stuckOnce   sync.Once

	mutex    sync.Mutex
	buffered int
}

// Wrap は、conn を黙らせられる接続にする。
func Wrap(conn net.Conn) *Conn {
	return &Conn{Conn: conn, silent: make(chan struct{}), closed: make(chan struct{}), stuck: make(chan struct{})}
}

// Silence は、相手を黙らせる。接続は閉じない。
func (c *Conn) Silence() { c.silenceOnce.Do(func() { close(c.silent) }) }

// Stuck は、黙ったあとの書き込みが送信バッファを使い切って止まると閉じる。
func (c *Conn) Stuck() <-chan struct{} { return c.stuck }

func (c *Conn) Read(buffer []byte) (int, error) {
	read, err := c.Conn.Read(buffer)
	if !c.isSilent() {
		return read, err
	}
	<-c.closed
	return 0, net.ErrClosed
}

func (c *Conn) Write(content []byte) (int, error) {
	if !c.isSilent() {
		return c.Conn.Write(content)
	}
	c.mutex.Lock()
	c.buffered += len(content)
	full := c.buffered > sendBuffer
	c.mutex.Unlock()
	if !full {
		return len(content), nil
	}
	c.stuckOnce.Do(func() { close(c.stuck) })
	<-c.closed
	return 0, net.ErrClosed
}

// Close は、止まっている読み書きを解く。
func (c *Conn) Close() error {
	c.closeOnce.Do(func() { close(c.closed) })
	return c.Conn.Close()
}

func (c *Conn) isSilent() bool {
	select {
	case <-c.silent:
		return true
	default:
		return false
	}
}
