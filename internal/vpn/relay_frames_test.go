package vpn

import (
	"encoding/binary"
	"errors"
	"io"
	"net"
	"testing"
	"time"
)

// framedPair は、互いにつながった中継のフレームの両端を返す。下の接続は net.Pipe で、送る側だけを閉じる
// 仕組みを持たない。終わりが届くなら、それはフレームで知らせたものである。
func framedPair(t *testing.T) (net.Conn, net.Conn) {
	t.Helper()
	near, far := net.Pipe()
	t.Cleanup(func() {
		_ = near.Close()
		_ = far.Close()
	})
	deadline := time.Now().Add(5 * time.Second)
	_ = near.SetDeadline(deadline)
	_ = far.SetDeadline(deadline)
	return FramedRelay(near), FramedRelay(far)
}

// 送る側が終わったことは、下の接続を閉じずに相手へ届き、相手はそのあとも返事を送れる。
func TestAFramedRelayPassesTheEndOfInputWithoutClosingTheConnection(t *testing.T) {
	near, far := framedPair(t)
	sent := make(chan error, 1)
	go func() {
		if _, err := near.Write([]byte("hello")); err != nil {
			sent <- err
			return
		}
		sent <- near.(interface{ CloseWrite() error }).CloseWrite()
	}()

	received, err := io.ReadAll(far)
	if err != nil || string(received) != "hello" {
		t.Fatalf("受け取ったもの = %q, %v", received, err)
	}
	if err := <-sent; err != nil {
		t.Fatal(err)
	}
	go func() { _, _ = far.Write([]byte("bye")) }()
	answer := make([]byte, 3)
	if _, err := io.ReadFull(near, answer); err != nil || string(answer) != "bye" {
		t.Fatalf("終わりを伝えたあとの返事 = %q, %v", answer, err)
	}
}

// 大きな書き込みも、受け取る側には書いた順のまま届く。
func TestAFramedRelayCarriesAWriteLargerThanOneFrame(t *testing.T) {
	near, far := framedPair(t)
	written := make([]byte, 3*maxRelayFrameBytes+7)
	for index := range written {
		written[index] = byte(index % 251)
	}
	go func() {
		_, _ = near.Write(written)
		_ = near.(interface{ CloseWrite() error }).CloseWrite()
	}()

	received, err := io.ReadAll(far)
	if err != nil || string(received) != string(written) {
		t.Fatalf("受け取った長さ = %d, %v", len(received), err)
	}
}

// 相手がフレームを使わずにバイト列を送ってきたとき（中継を古い sshc とつないだとき）は、待ち続けずに失敗する。
func TestAFramedRelayRefusesBytesThatAreNotFrames(t *testing.T) {
	near, far := net.Pipe()
	defer func() { _ = near.Close() }()
	framed := FramedRelay(far)
	_ = framed.SetDeadline(time.Now().Add(5 * time.Second))
	go func() { _, _ = near.Write([]byte("SSH-2.0-OpenSSH_9.6\r\n")) }()

	if _, err := framed.Read(make([]byte, 64)); !errors.Is(err, ErrRelayFrame) {
		t.Fatalf("Read = %v, want ErrRelayFrame", err)
	}
}

// 相手が終わりを伝えずに接続ごと閉じたときは、そこを終わりとして読む。
func TestAFramedRelayReadsTheEndWhenThePeerClosesTheConnection(t *testing.T) {
	near, far := net.Pipe()
	framed := FramedRelay(far)
	_ = framed.SetDeadline(time.Now().Add(5 * time.Second))
	go func() {
		header := make([]byte, relayFrameHeaderBytes)
		binary.BigEndian.PutUint32(header, 2)
		_, _ = near.Write(append(header, 'o', 'k'))
		_ = near.Close()
	}()

	received, err := io.ReadAll(framed)
	if err != nil || string(received) != "ok" {
		t.Fatalf("受け取ったもの = %q, %v", received, err)
	}
}

// 閉じるときは、まだ知らせていなければ、送り終えたことを先に知らせる。相手は、接続ごと閉じるのを待たずに
// 終わりを読める。
func TestClosingAFramedRelayTellsThePeerThatSendingEndedFirst(t *testing.T) {
	near, far := net.Pipe()
	defer func() { _ = far.Close() }()
	_ = far.SetDeadline(time.Now().Add(5 * time.Second))
	go func() { _ = FramedRelay(near).Close() }()

	header := make([]byte, relayFrameHeaderBytes)
	if _, err := io.ReadFull(far, header); err != nil || binary.BigEndian.Uint32(header) != 0 {
		t.Fatalf("閉じる前に届いたもの = %v, %v, want a frame of length 0", header, err)
	}
}
