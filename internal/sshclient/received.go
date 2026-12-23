package sshclient

import (
	"net"
	"sync/atomic"

	"golang.org/x/crypto/ssh"
)

// receivingConn は、SSH の下の輸送から届いたバイトを数える。相手が生きているかを、keepalive の答えのほかに、
// 何かが届いているかでも確かめるために使う（Connection.Ping）。SSH サーバーが名乗ったかも覚える（newClientConn）。
type receivingConn struct {
	net.Conn
	received atomic.Int64
	// greeted は、SSH サーバーの最初の行（sshGreeting で始まる行）が届いたかである。
	greeted atomic.Bool
	// greetingMatched は、いまの行の先頭が sshGreeting と何文字一致したかである。一致しない行では
	// notGreetingLine にする。読むのは一度に1つの goroutine だけなので、Read の中だけで使う。
	greetingMatched int
}

// sshGreeting は、SSH サーバーが最初に名乗る行の先頭である（RFC 4253 の 4.2）。サーバーはその前に別の行を送ってよい。
const sshGreeting = "SSH-"

const notGreetingLine = -1

func (c *receivingConn) Read(buffer []byte) (int, error) {
	read, err := c.Conn.Read(buffer)
	c.received.Add(int64(read))
	if !c.greeted.Load() {
		c.lookForGreeting(buffer[:read])
	}
	return read, err
}

func (c *receivingConn) lookForGreeting(received []byte) {
	for _, character := range received {
		switch {
		case character == '\n':
			c.greetingMatched = 0
		case c.greetingMatched != notGreetingLine && character == sshGreeting[c.greetingMatched]:
			c.greetingMatched++
		default:
			c.greetingMatched = notGreetingLine
		}
		if c.greetingMatched == len(sshGreeting) {
			c.greeted.Store(true)
			return
		}
	}
}

// receivingClientConn は、下の輸送が数えたバイトを読める ssh.Conn である。
type receivingClientConn struct {
	ssh.Conn
	transport *receivingConn
}

// receivedBytes は、client の輸送からこれまでに届いたバイトの数を返す。
func receivedBytes(client *ssh.Client) int64 {
	connection, counted := client.Conn.(receivingClientConn)
	if !counted {
		return 0
	}
	return connection.transport.received.Load()
}
