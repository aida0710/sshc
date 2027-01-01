package sshclient

import (
	"errors"
	"io"

	"golang.org/x/crypto/ssh"
)

// runWithInput は、コマンドを始め、input を標準入力へ送りながら、終わるまで待つ。input が nil なら、空の標準入力を渡す。
//
// session.Stdin と session.Run は使わない。コマンドが標準入力を読み切らずに終了コード0で終わると（head、grep -q）、残りを
// 送れなかったことを io.EOF の失敗として返すので、成功が接続の失敗に見える。OpenSSH の ssh と同じく、残りは捨てる。
func runWithInput(session *ssh.Session, line string, input io.Reader) error {
	stdin, err := session.StdinPipe()
	if err != nil {
		return err
	}
	if err := session.Start(line); err != nil {
		return err
	}
	inputFailure := make(chan error, 1)
	go func() {
		// 標準入力を閉じるのは、失敗を渡したあとにする。閉じるとコマンドが終わりうるので、先に閉じると、下で見落とす。
		defer func() { _ = stdin.Close() }()
		if err := sendInput(stdin, input); err != nil {
			inputFailure <- err
		}
	}()
	if err := session.Wait(); err != nil {
		return err
	}
	select {
	case err := <-inputFailure:
		return err
	default:
		// 送り終えるのを待たない。ターミナルやパイプの標準入力は、コマンドが終わっても終わらないことがある。
		return nil
	}
}

// sendInput は、input を終わりまで stdin へ送る。読み取りや文字コードの変換の失敗は返す。
func sendInput(stdin io.Writer, input io.Reader) error {
	if input == nil {
		return nil
	}
	_, err := io.Copy(stdin, input)
	// input の終わりでは nil になる。io.EOF になるのは、コマンドが終わって、送り先が閉じたときだけである。
	if errors.Is(err, io.EOF) {
		return nil
	}
	return err
}
