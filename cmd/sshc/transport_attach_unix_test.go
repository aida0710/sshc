//go:build unix

package main

import (
	"context"
	"io"
	"strings"
	"testing"

	"sshc/internal/localterminal/localterminaltest"
	"sshc/internal/terminal"
)

// windowSizedStream は、伝えられたターミナルの大きさを覚える偽の接続である。
type windowSizedStream struct {
	*fakeDuplex
	size terminal.Size
}

func (stream *windowSizedStream) SetWindowSize(width, height uint16) error {
	stream.size = terminal.Size{Cols: width, Rows: height}
	return nil
}

// Windows のコンソールは、大きさを出力のハンドルにしか答えない。入力と出力で大きさの違う
// ターミナルを渡し、出力の大きさが届くことを確かめる。
func TestInteractiveTransportTellsTheServerTheSizeOfTheTerminalItDrawsOn(t *testing.T) {
	input := localterminaltest.Open(t, terminal.Size{Cols: 60, Rows: 20})
	want := terminal.Size{Cols: 132, Rows: 43}
	output := localterminaltest.Open(t, want)
	stream := &windowSizedStream{fakeDuplex: &fakeDuplex{reader: strings.NewReader("")}}

	if err := attachTransport(context.Background(), stream, input, output, io.Discard); err != nil {
		t.Fatal(err)
	}
	if stream.size != want {
		t.Fatalf("size = %+v, want %+v", stream.size, want)
	}
}
