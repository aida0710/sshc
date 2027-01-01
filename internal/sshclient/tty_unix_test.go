//go:build unix

package sshclient_test

import (
	"context"
	"testing"

	"sshc/internal/localterminal/localterminaltest"
	"sshc/internal/sshclient"
	"sshc/internal/terminal"
)

// Windows のコンソールは、大きさを出力のハンドルにしか答えない。入力と出力で大きさの違う
// ターミナルを渡し、出力の大きさが届くことを確かめる。
func TestAttachTellsTheRemoteTheSizeOfTheTerminalItDrawsOn(t *testing.T) {
	input := localterminaltest.Open(t, terminal.Size{Cols: 60, Rows: 20})
	want := terminal.Size{Cols: 132, Rows: 43}
	output := localterminaltest.Open(t, want)

	// 先に終わらせておくと、Attach は大きさを伝えたあと、入力を待たずに戻る。
	process := newFakeProcess(terminal.ExitInfo{})
	process.finish()
	if _, err := sshclient.Attach(context.Background(), process, input, output); err != nil {
		t.Fatal(err)
	}

	if _, sizes := process.recorded(); len(sizes) != 1 || sizes[0] != want {
		t.Fatalf("sizes = %+v, want only %+v", sizes, want)
	}
}
