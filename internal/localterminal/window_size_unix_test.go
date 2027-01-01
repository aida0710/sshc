//go:build unix

package localterminal_test

import (
	"io"
	"os"
	"testing"

	"sshc/internal/localterminal"
	"sshc/internal/localterminal/localterminaltest"
	"sshc/internal/terminal"
)

func TestWindowSizePrefersTheTerminalItDrawsOn(t *testing.T) {
	wide := terminal.Size{Cols: 132, Rows: 43}
	narrow := terminal.Size{Cols: 60, Rows: 20}
	pipe, pipeWriter, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = pipe.Close(), pipeWriter.Close() }()

	for name, example := range map[string]struct {
		input  *os.File
		output io.Writer
		want   terminal.Size
		wantOK bool
	}{
		"出力のターミナルの大きさを返す":              {localterminaltest.Open(t, narrow), localterminaltest.Open(t, wide), wide, true},
		"出力がパイプなら入力のターミナルの大きさを返す":      {localterminaltest.Open(t, narrow), pipe, narrow, true},
		"出力がファイルでなければ入力のターミナルの大きさを返す":  {localterminaltest.Open(t, narrow), io.Discard, narrow, true},
		"入力がターミナルでなくても出力のターミナルの大きさを返す": {pipe, localterminaltest.Open(t, wide), wide, true},
		"どちらもターミナルでなければ大きさは分からない":      {pipe, pipe, terminal.Size{}, false},
	} {
		t.Run(name, func(t *testing.T) {
			got, ok := localterminal.WindowSize(example.input, example.output)
			if got != example.want || ok != example.wantOK {
				t.Fatalf("WindowSize = %+v, %t, want %+v, %t", got, ok, example.want, example.wantOK)
			}
		})
	}
}
