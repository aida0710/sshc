//go:build unix

// Package localterminaltest は、ほかの package のテストが、手元のターミナルの代わりに使う
// 擬似ターミナルを開く。
package localterminaltest

import (
	"os"
	"testing"

	"github.com/creack/pty"

	"sshc/internal/terminal"
)

// Open は、大きさが size の擬似ターミナルを開き、プログラムが読み書きする側を返す。テストが
// 終わると閉じる。
func Open(t *testing.T, size terminal.Size) *os.File {
	t.Helper()
	master, tty, err := pty.Open()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = tty.Close()
		_ = master.Close()
	})
	if err := pty.Setsize(tty, &pty.Winsize{Cols: size.Cols, Rows: size.Rows}); err != nil {
		t.Fatal(err)
	}
	return tty
}
