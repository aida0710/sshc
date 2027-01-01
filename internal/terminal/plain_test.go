package terminal_test

import (
	"strings"
	"testing"

	"sshc/internal/terminal"
)

func TestPlainTextRemovesTerminalControlsWithoutDamagingText(t *testing.T) {
	input := []byte("\x1b[31m赤\x1b[0m\r\nplain\ttext\x00\x7f")
	if got := terminal.PlainTextFrom(input, 0); got != "赤\nplain\ttext" {
		t.Fatalf("PlainTextFrom() = %q", got)
	}
}

func TestPlainTextDoesNotExposeOSCOrControlStringPayloads(t *testing.T) {
	input := []byte("before\x1b]8;;https://secret.invalid\x1b\\link\x1b]8;;\x1b\\" +
		"\x1bPprivate terminal data\x1b\\after")
	got := terminal.PlainTextFrom(input, 0)
	if got != "beforelinkafter" || strings.Contains(got, "secret") || strings.ContainsRune(got, '\x1b') {
		t.Fatalf("PlainTextFrom() = %q", got)
	}
}

func TestPlainTextLeavesOutTheCommandTimesTheEngineAdds(t *testing.T) {
	input := []byte("$ make\r\n\x1b]133;C\x07\x1b]7742;C;1761700000000\x07built\r\n\x1b]133;D;0\x07\x1b]7742;D;1761700004200\x07$ ")
	if got := terminal.PlainTextFrom(input, 0); got != "$ make\nbuilt\n$ " {
		t.Fatalf("PlainTextFrom() = %q", got)
	}
}

func TestPlainTextTurnsStandaloneCarriageReturnsIntoTranscriptLines(t *testing.T) {
	if got := terminal.PlainTextFrom([]byte("10%\r20%\r\nDone"), 0); got != "10%\n20%\nDone" {
		t.Fatalf("PlainTextFrom() = %q", got)
	}
}

func TestPlainTextFromCarriesEscapeStateAcrossTheCursor(t *testing.T) {
	for _, test := range []struct {
		input string
		emit  int
		want  string
	}{
		{"before\x1b[31mred\x1b[0mafter", len("before\x1b[3"), "redafter"},
		{"before\x1b]8;;https://secret.invalid\x1b\\link\x1b]8;;\x1b\\after", len("before\x1b]8;;http"), "linkafter"},
	} {
		got := terminal.PlainTextFrom([]byte(test.input), test.emit)
		if got != test.want || strings.ContainsRune(got, '\x1b') || strings.Contains(got, "31m") || strings.Contains(got, "secret") {
			t.Errorf("PlainTextFrom(%q, %d) = %q, want %q", test.input, test.emit, got, test.want)
		}
	}
}

func TestPlainTextRemovesEscapeSequencesWithIntermediateBytesWhole(t *testing.T) {
	for _, test := range []struct {
		name  string
		input string
		emit  int
		want  string
	}{
		{name: "the color reset of xterm-256color in a prompt", input: "\x1b[1maida@r100\x1b(B\x1b[m:~$ ", want: "aida@r100:~$ "},
		{name: "line drawing switched on and off", input: "\x1b(0qqq\x1b(B done", want: "qqq done"},
		{name: "screen alignment", input: "a\x1b#8b", want: "ab"},
		{name: "UTF-8 selected", input: "a\x1b%Gb", want: "ab"},
		{name: "several intermediate bytes", input: "a\x1b$(Db", want: "ab"},
		{name: "a final byte that would start a CSI on its own", input: "a\x1b([b", want: "ab"},
		{name: "another sequence before the final byte", input: "a\x1b(\x1b[31mb", want: "ab"},
		{name: "a cursor inside the sequence", input: "before\x1b(Bafter", emit: len("before\x1b("), want: "after"},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := terminal.PlainTextFrom([]byte(test.input), test.emit); got != test.want {
				t.Fatalf("PlainTextFrom(%q, %d) = %q, want %q", test.input, test.emit, got, test.want)
			}
		})
	}
}
