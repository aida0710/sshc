package localterminal

import (
	"io"
	"os"

	"golang.org/x/term"

	"sshc/internal/terminal"
)

// WindowSize は、手元のターミナルの大きさを返す。どちらもターミナルでなければ false を返す。
//
// 先に output に尋ねるのは、Windows のコンソールが、大きさを出力のハンドルにしか答えないためで
// ある。output をパイプやファイルへ向けているときは、input に尋ねる。
func WindowSize(input *os.File, output io.Writer) (terminal.Size, bool) {
	if screen, ok := output.(*os.File); ok {
		if size, ok := fileWindowSize(screen); ok {
			return size, true
		}
	}
	return fileWindowSize(input)
}

func fileWindowSize(file *os.File) (terminal.Size, bool) {
	cols, rows, err := term.GetSize(int(file.Fd()))
	if err != nil {
		return terminal.Size{}, false
	}
	return terminal.Size{Cols: uint16(cols), Rows: uint16(rows)}, true
}
