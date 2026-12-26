package enginelog

import (
	"errors"
	"fmt"
	"io/fs"
	"slices"
	"strings"
	"testing"

	"sshc/internal/platform/windowsacl/acltest"
)

// numberedLines は、「名前 番号」の行を count 行並べたログの中身を返す。
func numberedLines(name string, count int) string {
	var body strings.Builder
	for line := range count {
		fmt.Fprintf(&body, "%s %d\n", name, line)
	}
	return body.String()
}

func TestRecentReturnsTheLastLinesOfALogLongerThanTheFirstRead(t *testing.T) {
	stateDir := t.TempDir()
	const written = 40_000
	acltest.WritePrivateFile(t, Path(stateDir), []byte(numberedLines("line", written)))
	const asked = 20_000
	lines, err := Recent(stateDir, asked)
	if err != nil {
		t.Fatal(err)
	}
	if len(lines) != asked || lines[0] != fmt.Sprintf("line %d", written-asked) || lines[asked-1] != fmt.Sprintf("line %d", written-1) {
		t.Fatalf("%d lines, from %q to %q", len(lines), lines[0], lines[len(lines)-1])
	}
}

func TestRecentContinuesIntoThePreviousLogRightAfterARotation(t *testing.T) {
	stateDir := t.TempDir()
	acltest.WritePrivateFile(t, Path(stateDir), []byte(numberedLines("new", 2)))
	acltest.WritePrivateFile(t, Path(stateDir)+rotatedSuffix, []byte(numberedLines("old", 9)))
	for count, want := range map[int][]string{
		1: {"new 1"},
		2: {"new 0", "new 1"},
		4: {"old 7", "old 8", "new 0", "new 1"},
	} {
		lines, err := Recent(stateDir, count)
		if err != nil || !slices.Equal(lines, want) {
			t.Fatalf("the last %d lines = %q, %v; want %q", count, lines, err, want)
		}
	}
}

func TestRecentReturnsAShortLogWhole(t *testing.T) {
	stateDir := t.TempDir()
	acltest.WritePrivateFile(t, Path(stateDir), []byte("first\nstill being writ"))
	lines, err := Recent(stateDir, 100)
	if err != nil || !slices.Equal(lines, []string{"first", "still being writ"}) {
		t.Fatalf("lines = %q, %v", lines, err)
	}
}

func TestRecentSaysThatThereIsNoLog(t *testing.T) {
	if lines, err := Recent(t.TempDir(), 100); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("lines = %q, %v; want fs.ErrNotExist", lines, err)
	}
}

// Windows では、追記のために開いているファイルを、共有の指定が合わないと開けない。
func TestRecentReadsTheLogWhileTheEngineAppends(t *testing.T) {
	stateDir := t.TempDir()
	log, err := Open(stateDir, "test")
	if err != nil {
		t.Fatal(err)
	}
	defer log.Close()
	if _, err := log.WriteString("still running\n"); err != nil {
		t.Fatal(err)
	}
	lines, err := Recent(stateDir, 1)
	if err != nil || !slices.Equal(lines, []string{"still running"}) {
		t.Fatalf("lines = %q, %v", lines, err)
	}
}
