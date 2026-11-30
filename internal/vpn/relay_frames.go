package vpn

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"sync"
)

// engine の中継は、答えの行のあと、両方向ともバイト列をフレームに区切って運ぶ。フレームは、長さ（4 バイト、
// ビッグエンディアン）とその長さの中身である。長さ 0 のフレームは、送る側が送り終えたこと（ソケットの
// CloseWrite と同じこと）を知らせる。
//
// ソケットの CloseWrite で知らせないのは、Windows の AF_UNIX では、相手の CloseWrite と同じ頃に読み始めた
// Read に終わり（EOF）が届かず、止まったままになることがあるためである（#982。Windows 11 で、読み始めた
// 直後に CloseWrite すると 300 回に 2 回、2 秒待っても EOF が届かなかった）。中継は両方向ともいつも
// 読みかけなので、その重なりを避けられない。フレームの終わりは中身と同じく読めるので、確実に届く。

// relayFrameHeaderBytes は、フレームの長さを書く場所の大きさである。
const relayFrameHeaderBytes = 4

// maxRelayFrameBytes は、1 つのフレームの中身の上限である。io.Copy が一度に読む大きさ（32 KiB）より
// 大きくし、書き込み 1 回がふつうは 1 つのフレームに収まるようにする。上限を超える長さは、フレームでない
// バイト列（中継を古い sshc とつないだとき）とみなす。
const maxRelayFrameBytes = 64 * 1024

// ErrRelayFrame は、中継の相手がフレームでないものを送ってきたことを表す。
var ErrRelayFrame = errors.New("the vpn relay received bytes that are not a frame")

// framedRelay は、答えの行のあとの中継の接続を、フレームで読み書きする。締め切りなどは下の接続に従う。
type framedRelay struct {
	net.Conn
	// writing は、書き込みを 1 つずつにする。SSH のクライアントは複数の goroutine から書くことがあり、
	// フレームの長さと中身のあいだに別の書き込みが入ると、相手は区切りを読み違える。
	writing sync.Mutex
	// finished は、送り終えたことを知らせたあと真である。
	finished bool
	// reading は、読み込みを 1 つずつにする。remaining と ended を守る。
	reading sync.Mutex
	// remaining は、今のフレームの中身のうち、まだ読んでいないバイト数である。
	remaining int
	// ended は、相手が送り終えたことを知らせてきたあと真である。
	ended bool
}

// FramedRelay は、engine の中継との接続を、答えの行を読み書きしたあとのやり取りの形にする。CloseWrite は、
// 下の接続を閉じずに、送り終えたことを相手へ知らせる。
func FramedRelay(connection net.Conn) net.Conn {
	return &framedRelay{Conn: connection}
}

func (relay *framedRelay) Read(buffer []byte) (int, error) {
	relay.reading.Lock()
	defer relay.reading.Unlock()
	if relay.ended {
		return 0, io.EOF
	}
	if relay.remaining == 0 {
		if err := relay.readHeader(); err != nil {
			return 0, err
		}
	}
	if len(buffer) > relay.remaining {
		buffer = buffer[:relay.remaining]
	}
	read, err := relay.Conn.Read(buffer)
	relay.remaining -= read
	if errors.Is(err, io.EOF) && relay.remaining > 0 {
		err = io.ErrUnexpectedEOF
	}
	return read, err
}

// readHeader は、次のフレームの長さを読む。長さ 0 なら、相手は送り終えた。相手が知らせずに接続ごと
// 閉じたときも、そこを終わりとして io.EOF を返す。
func (relay *framedRelay) readHeader() error {
	header := make([]byte, relayFrameHeaderBytes)
	if _, err := io.ReadFull(relay.Conn, header); err != nil {
		return err
	}
	length := binary.BigEndian.Uint32(header)
	if length > maxRelayFrameBytes {
		// 区切りを読み違えたまま読み進めると、相手と互いを待ち続けることがある。接続ごと閉じて、
		// 逆向きの中継も終わらせる。
		_ = relay.Conn.Close()
		return fmt.Errorf("%w: a frame of %d bytes", ErrRelayFrame, length)
	}
	if length == 0 {
		relay.ended = true
		return io.EOF
	}
	relay.remaining = int(length)
	return nil
}

func (relay *framedRelay) Write(data []byte) (int, error) {
	relay.writing.Lock()
	defer relay.writing.Unlock()
	if relay.finished {
		return 0, net.ErrClosed
	}
	written := 0
	for written < len(data) {
		chunk := data[written:min(len(data), written+maxRelayFrameBytes)]
		if err := relay.writeFrame(chunk); err != nil {
			return written, err
		}
		written += len(chunk)
	}
	return written, nil
}

// CloseWrite は、送り終えたことを相手へ知らせる。下の接続は閉じないので、相手からはそのあとも読める。
func (relay *framedRelay) CloseWrite() error {
	relay.writing.Lock()
	defer relay.writing.Unlock()
	if relay.finished {
		return nil
	}
	relay.finished = true
	return relay.writeFrame(nil)
}

// Close は、まだ送り終えたことを知らせていなければ知らせてから閉じる。相手が接続ごと閉じるのを読みかけの
// Read で待つと、Windows の AF_UNIX では、閉じたことも届かないことがある（#982。相手が先に閉じて proxy が
// 戻るとき、engine の中継は proxy からの終わりを待っている）。別の goroutine が書いている最中なら、知らせずに
// 閉じる。書き終わるのを待つと、相手が読まなくなったときに閉じられない。
func (relay *framedRelay) Close() error {
	if relay.writing.TryLock() {
		if !relay.finished {
			relay.finished = true
			_ = relay.writeFrame(nil)
		}
		relay.writing.Unlock()
	}
	return relay.Conn.Close()
}

// writeFrame は、長さと中身を 1 回の書き込みで送る。
func (relay *framedRelay) writeFrame(chunk []byte) error {
	frame := make([]byte, relayFrameHeaderBytes, relayFrameHeaderBytes+len(chunk))
	binary.BigEndian.PutUint32(frame, uint32(len(chunk)))
	_, err := relay.Conn.Write(append(frame, chunk...))
	return err
}
