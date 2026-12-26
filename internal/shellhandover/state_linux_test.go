package shellhandover

import (
	"reflect"
	"strings"
	"testing"
	"time"

	"sshc/internal/terminal"
)

func stateFile(t *testing.T) *stateFileForTest {
	t.Helper()
	file, err := newStateFile()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = file.Close() })
	return &stateFileForTest{t: t, Handover: &Handover{state: file}}
}

type stateFileForTest struct {
	*Handover
	t *testing.T
}

func (file *stateFileForTest) write(shells ...terminal.KeptShell) {
	file.t.Helper()
	if err := file.Record(shells); err != nil {
		file.t.Fatal(err)
	}
}

func (file *stateFileForTest) read() []terminal.KeptShell {
	file.t.Helper()
	shells, err := readState(file.state)
	if err != nil {
		file.t.Fatal(err)
	}
	return shells
}

func TestTheNextEngineReadsWhatTheLastRecordHeld(t *testing.T) {
	file := stateFile(t)
	long := terminal.KeptShell{ID: "a", Title: strings.Repeat("long ", 4000), Output: &terminal.KeptOutput{Data: []byte("\x1b[1m\xff\x00")}}
	file.write(long, terminal.KeptShell{ID: "b"})
	want := []terminal.KeptShell{{
		ID: "c", Started: time.Date(2026, 12, 26, 1, 2, 3, 0, time.UTC), Size: terminal.Size{Cols: 90, Rows: 20},
		Output: &terminal.KeptOutput{Start: 7, Data: []byte("\x1b[1m\xff\x00"), Sizes: []terminal.SizeAt{{At: 7, Size: terminal.Size{Cols: 90, Rows: 20}}}},
	}}
	file.write(want...)
	if got := file.read(); !reflect.DeepEqual(got, want) {
		t.Fatalf("read %+v, want %+v", got, want)
	}
	if size, err := file.state.Stat(); err != nil || size.Size() > 1000 {
		t.Fatalf("the memory of the longer record was not returned: %v, %v", size.Size(), err)
	}
	file.write()
	if got := file.read(); len(got) != 0 {
		t.Fatalf("read %+v after an empty record", got)
	}
}

func TestARecordThatWasBeingWrittenIsNotRead(t *testing.T) {
	file := stateFile(t)
	if _, err := readState(file.state); err == nil {
		t.Fatal("an empty state was read")
	}
	file.write(terminal.KeptShell{ID: "a"})
	// 書き始めたところで強制終了すると、長さが 0 のまま残る。
	if err := writeStateLength(file.state, 0); err != nil {
		t.Fatal(err)
	}
	if shells, err := readState(file.state); err == nil {
		t.Fatalf("a half-written state was read as %+v", shells)
	}
}

func TestARecordInAnotherFormatIsNotRead(t *testing.T) {
	file := stateFile(t)
	file.write(terminal.KeptShell{ID: "a"})
	contents := make([]byte, 200)
	count, _ := file.state.ReadAt(contents, stateLengthBytes)
	later := strings.Replace(string(contents[:count]), `"Version":1`, `"Version":2`, 1)
	if _, err := file.state.WriteAt([]byte(later), stateLengthBytes); err != nil {
		t.Fatal(err)
	}
	if shells, err := readState(file.state); err == nil || !strings.Contains(err.Error(), "format 2") {
		t.Fatalf("a state in another format was read as %+v, %v", shells, err)
	}
}
