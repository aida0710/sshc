package claudecode

import (
	"encoding/binary"
	"errors"
	"slices"
	"strings"
	"testing"
)

// procargs2 は、kern.procargs2 の答えの形のバイト列を作る。
func procargs2(count uint32, executable string, words ...string) []byte {
	raw := binary.NativeEndian.AppendUint32(nil, count)
	raw = append(raw, executable...)
	raw = append(raw, 0, 0, 0)
	return append(raw, strings.Join(words, "\x00")+"\x00"...)
}

func TestTheStartOfAMacOSProcessIsSplitIntoArgumentsAndEnvironment(t *testing.T) {
	raw := procargs2(3, "/opt/homebrew/bin/claude", "claude", "--model", "opus", "HOME=/Users/r100", "CLAUDE_CONFIG_DIR=/Users/r100/.claude")
	started, err := splitProcessStart(raw)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(started.arguments, []string{"--model", "opus"}) {
		t.Errorf("arguments = %q", started.arguments)
	}
	if got := string(started.environment); got != "HOME=/Users/r100\x00CLAUDE_CONFIG_DIR=/Users/r100/.claude\x00" {
		t.Errorf("environment = %q", got)
	}
}

func TestAMacOSProcessStartThatClaimsMoreArgumentsThanItHasIsRefused(t *testing.T) {
	if _, err := splitProcessStart(procargs2(1<<31, "/bin/zsh", "zsh")); !errors.Is(err, errUnexpectedProcessArguments) {
		t.Errorf("err = %v", err)
	}
	if _, err := splitProcessStart([]byte{1, 0}); !errors.Is(err, errUnexpectedProcessArguments) {
		t.Errorf("short err = %v", err)
	}
}
