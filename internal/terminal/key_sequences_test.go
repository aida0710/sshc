package terminal_test

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

func TestKeysSendTheSequencesTheKeyBarSends(t *testing.T) {
	contents, err := os.ReadFile(filepath.Join("testdata", "key-sequences.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture struct {
		Examples []struct {
			Key                   string `json:"key"`
			ApplicationCursorKeys bool   `json:"applicationCursorKeys"`
			Sequence              string `json:"sequence"`
		} `json:"examples"`
	}
	if err := json.Unmarshal(contents, &fixture); err != nil || len(fixture.Examples) == 0 {
		t.Fatalf("read %d examples, %v", len(fixture.Examples), err)
	}
	for _, example := range fixture.Examples {
		got, err := terminal.KeyInput([]string{example.Key}, example.ApplicationCursorKeys)
		if err != nil || got != example.Sequence {
			t.Errorf("%s (application cursor keys %v) = %q, %v; want %q", example.Key, example.ApplicationCursorKeys, got, err, example.Sequence)
		}
	}
}

func TestKeysCanBeSingleCharacters(t *testing.T) {
	for key, want := range map[string]string{
		"y": "y", "1": "1", "あ": "あ", "+": "+", "-": "-", "Space": " ",
		"Shift+a": "A", "Alt+b": "\x1bb", "Ctrl+x": "\x18", "Ctrl+[": "\x1b", "Ctrl+Space": "\x00", "Alt++": "\x1b+",
	} {
		if got, err := terminal.KeyInput([]string{key}, false); err != nil || got != want {
			t.Errorf("%s = %q, %v; want %q", key, got, err, want)
		}
	}
}

func TestKeysThatNoTerminalSendsAreRefused(t *testing.T) {
	for _, key := range []string{"", "Esc", "escape", "yes", "Ctrl", "Ctrl+", "Ctrl+1", "Ctrl+Enter", "Shift+Escape", "Meta+a", "\x03", "\xff", "F13"} {
		if got, err := terminal.KeyInput([]string{"a", key}, false); !errors.Is(err, terminal.ErrUnknownKey) {
			t.Errorf("%q = %q, %v; want ErrUnknownKey", key, got, err)
		}
	}
}

func TestNamedKeysAreAllKnown(t *testing.T) {
	if _, err := terminal.KeyInput(terminal.KeyNames(), false); err != nil {
		t.Fatal(err)
	}
}

func TestPressedArrowsFollowTheModeOfTheRunningProgram(t *testing.T) {
	registry, starter := newRegistry(terminal.DefaultLimits())
	session := openShell(t, registry)
	target, err := registry.CommandTarget(session.ID())
	if err != nil {
		t.Fatal(err)
	}
	fed := uint64(0)
	// press は、output を出したあとに ArrowUp を押し、届いた列を返す。
	press := func(output string) string {
		fed += uint64(len(output))
		starter.last().feed(output)
		testwait.Until(t, func() bool {
			_, reached := session.ReadControl(fed, 0)
			return reached
		})
		sent := len(starter.last().keystrokes())
		if err := registry.WriteKeys(context.Background(), target, []string{"ArrowUp"}); err != nil {
			t.Fatal(err)
		}
		return starter.last().keystrokes()[sent:]
	}
	for _, step := range []struct{ name, output, want string }{
		{"at the start", "$ ", "\x1b[A"},
		{"after the program turned the mode on", "\x1b[?1;1049h", "\x1bOA"},
		{"after it turned another mode off", "\x1b[?25l", "\x1bOA"},
		{"after it turned the mode off", "\x1b[?1l", "\x1b[A"},
		{"after a soft reset", "\x1b[?1h\x1b[!p", "\x1b[A"},
		{"after a full reset", "\x1b[?1h\x1bc", "\x1b[A"},
	} {
		if got := press(step.output); got != step.want {
			t.Errorf("%s: ArrowUp sent %q, want %q", step.name, got, step.want)
		}
	}
}
