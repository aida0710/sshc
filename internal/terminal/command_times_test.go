package terminal_test

import (
	"bytes"
	"context"
	"regexp"
	"strconv"
	"testing"
	"time"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

func TestTheTimesTheShellStartedAndFinishedACommandFollowItsMarksInTheOutput(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return spy.count() >= 1 })
	before := time.Now().UnixMilli()
	spy.at(0).feed("$ make\r\n\x1b]133;C\x07building\r\n\x1b]133;D;2\x07$ ")
	testwait.Until(t, func() bool { return bytes.Contains(snapshotOf(session), []byte("\x1b]7742;D;")) })
	after := time.Now().UnixMilli()

	output := snapshotOf(session)
	requireInOrder(t, output, "\x1b]133;C\x07", "\x1b]7742;C;", "\x1b]133;D;2\x07", "\x1b]7742;D;")
	marks := regexp.MustCompile("\x1b]7742;([CD]);(\\d+)\a").FindAllSubmatch(output, -1)
	if len(marks) != 2 {
		t.Fatalf("time marks = %q", marks)
	}
	started, _ := strconv.ParseInt(string(marks[0][2]), 10, 64)
	finished, _ := strconv.ParseInt(string(marks[1][2]), 10, 64)
	if started < before || finished > after || finished < started {
		t.Fatalf("started %d, finished %d, not within %d..%d", started, finished, before, after)
	}
}

// 読み取りは、別のシーケンスや文字の途中で終わることがある。時刻をその途中へ書くと、ターミナルは途中のシーケンスを
// 打ち切り、残りを字として出す。
func TestTheTimeOfACommandIsWrittenRightAfterItsMarkSoThatItDoesNotCutWhatFollows(t *testing.T) {
	cases := []struct {
		name   string
		reads  []string
		intact string
	}{
		{
			name:   "プロンプトの印の途中で読み取りが切れても、印は切れない",
			reads:  []string{"a8\r\n\x1b]133;D;0\x07\x1b]1", "33;A\x07~ $ "},
			intact: "\x1b]133;A\x07~ $ ",
		},
		{
			name:   "文字の途中で読み取りが切れても、文字は切れない",
			reads:  []string{"\x1b]133;D;0\x07\xe3\x81", "\x82 $ "},
			intact: "あ $ ",
		},
		{
			name:   "ST で終わる印のあとでも、続くシーケンスは切れない",
			reads:  []string{"\x1b]133;D;0\x1b\\\x1b[3", "2m~ $ "},
			intact: "\x1b[32m~ $ ",
		},
		{
			name:   "開始と終了が同じ読み取りにあっても、続くシーケンスは切れない",
			reads:  []string{"\x1b]133;C\x07done\r\n\x1b]133;D;0\x07\x1b]1", "33;A\x07~ $ "},
			intact: "\x1b]133;A\x07~ $ ",
		},
	}
	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			spy := &openSpy{}
			registry, _ := newFastRegistry()
			session, err := registry.Open(context.Background(), terminal.Spec{
				Kind: terminal.KindSSH, Alias: "pelican", Title: "pelican", Open: spy.open,
			})
			if err != nil {
				t.Fatal(err)
			}
			testwait.Until(t, func() bool { return spy.count() >= 1 })
			for _, read := range testCase.reads {
				spy.at(0).feed(read)
			}
			testwait.Until(t, func() bool { return bytes.HasSuffix(snapshotOf(session), []byte(" $ ")) })

			output := snapshotOf(session)
			if !bytes.Contains(output, []byte(testCase.intact)) {
				t.Fatalf("output = %q, want %q in one piece", output, testCase.intact)
			}
			if !bytes.Contains(output, []byte("\x1b]7742;D;")) {
				t.Fatalf("output = %q, want the time of the end of the command", output)
			}
		})
	}
}
