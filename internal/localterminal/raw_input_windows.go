//go:build windows

package localterminal

import (
	"io"
	"os"

	"golang.org/x/sys/windows"
)

// RawInput は、raw モードにしたターミナル input を、打たれたとおりに読む io.Reader を返す。
//
// os.File は、コンソールから読んだ Ctrl+Z（0x1A）を、コンソールのモードを見ずに入力の終わりと
// して扱う。raw モードの Ctrl+Z は接続先へ送る文字なので、os.File を通さずにコンソールを読む。
func RawInput(input *os.File) io.Reader {
	return &utf16Reader{readUnits: func(units []uint16) (int, error) {
		var count uint32
		err := windows.ReadConsole(windows.Handle(input.Fd()), &units[0], uint32(len(units)), &count, nil)
		return int(count), err
	}}
}
