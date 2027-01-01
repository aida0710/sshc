package sshclient

import (
	"context"
	"io"
	"os"
	"os/signal"
	"sync"

	"golang.org/x/term"

	"sshc/internal/localterminal"
	"sshc/internal/terminal"
)

// Attach は、このプロセスのターミナルを SSH のセッションへつなぐ。
//
// 戻るのはセッションが終わったときで、返すのはリモートの終了コードである。
//
// ターミナルの状態は必ず元に戻す。戻さないと、このコマンドが終わったあとの
// シェルがエコーも改行も失ったままになる。だから復元は defer に置く。
// 途中でどう抜けても通る道に置くしかない。
func Attach(ctx context.Context, process terminal.Process, in *os.File, out io.Writer) (int, error) {
	size := terminal.DefaultSize()
	descriptor := int(in.Fd())
	var typed io.Reader = in

	// テレタイプでなければ raw にしない。大きさも問い合わせない。
	// パイプの中で走っているときがそれで、その場合でも読み書きは通る。
	if term.IsTerminal(descriptor) {
		state, err := term.MakeRaw(descriptor)
		if err != nil {
			return 0, err
		}
		defer func() { _ = term.Restore(descriptor, state) }()
		typed = localterminal.RawInput(in)

		if cols, rows, err := term.GetSize(descriptor); err == nil {
			size = terminal.Size{Cols: uint16(cols), Rows: uint16(rows)}
		}
		stop := watchResize(descriptor, process)
		defer stop()
	}
	_ = process.Resize(size)

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	var once sync.Once
	finish := func() { once.Do(func() { _ = process.Close() }) }

	// 読み手はこの goroutine を出ない。os.Stdin の Read は閉じても返らないので、
	// 待てば終わらない。セッションが終わったら、こちらは置いていく。
	go func() {
		_, _ = io.Copy(process, typed)
	}()
	go func() {
		<-ctx.Done()
		finish()
	}()

	_, copyErr := io.Copy(out, process)
	info := process.Wait()
	// 終わり方の文は Process の出力に含まれないので、リモートの出力のあとにここで書く。
	_, _ = io.WriteString(out, info.Notice)
	if info.TransportLossReason != "" {
		_, _ = io.WriteString(out, "\r\n"+info.TransportLossReason+"\r\n")
	}
	finish()
	if copyErr != nil && info.Code == 0 {
		return 0, copyErr
	}
	return info.Code, nil
}

// watchResize は、ターミナルの大きさが変わるたびにそれを送り直す。
//
// SIGWINCH を見ないと、ウィンドウを広げた瞬間から向こうのプログラムが
// 古い寸法で描き続ける。
func watchResize(descriptor int, process terminal.Process) func() {
	changed := make(chan os.Signal, 1)
	notifyResize(changed)
	done := make(chan struct{})
	go func() {
		for {
			select {
			case <-done:
				return
			case <-changed:
				cols, rows, err := term.GetSize(descriptor)
				if err != nil {
					continue
				}
				_ = process.Resize(terminal.Size{Cols: uint16(cols), Rows: uint16(rows)})
			}
		}
	}()
	return func() {
		close(done)
		signal.Stop(changed)
	}
}
