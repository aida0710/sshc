//go:build windows

package localterminal_test

import (
	"context"
	"io"
	"os"
	"os/exec"
	"syscall"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/term"

	"sshc/internal/localterminal"
	"sshc/internal/terminal"
)

// consoleHelperLimit は、コンソールを持つ子プロセスが終わるまで待つ上限である。打鍵が読めないと
// 子は待ち続けるので、ここで止めて失敗にする。
const consoleHelperLimit = 30 * time.Second

// keyEventRecord は、Windows の INPUT_RECORD のうち、キーの入力（KEY_EVENT）の形である。
type keyEventRecord struct {
	eventType       uint16
	_               uint16
	keyDown         int32
	repeat          uint16
	virtualKey      uint16
	virtualScanCode uint16
	unicodeChar     uint16
	controlKeyState uint32
}

func TestRawInputReadsCtrlZFromAWindowsConsoleAndKeepsReading(t *testing.T) {
	inNewConsole(t, readTypedCtrlZ)
}

func TestWindowSizeIsTheSizeOfTheWindowsConsole(t *testing.T) {
	inNewConsole(t, func(t *testing.T) {
		input, output := openConsole(t, "CONIN$"), openConsole(t, "CONOUT$")
		cols, rows, err := term.GetSize(int(output.Fd()))
		if err != nil {
			t.Fatal(err)
		}
		want := terminal.Size{Cols: uint16(cols), Rows: uint16(rows)}
		if got, ok := localterminal.WindowSize(input, output); !ok || got != want {
			t.Fatalf("WindowSize = %+v, %t, want %+v", got, ok, want)
		}
	})
}

// inNewConsole は、新しいコンソールを持つ子プロセスで、呼び出したテストを起動し直し、子の中で
// check を実行する。CI のサービスのセッションではプロセスの中からコンソールを作れないが、
// CREATE_NEW_CONSOLE で起動した子には Windows がコンソールを作る。
func inNewConsole(t *testing.T, check func(*testing.T)) {
	t.Helper()
	const childEnvironment = "SSHC_TEST_IN_NEW_CONSOLE"
	if os.Getenv(childEnvironment) == "1" {
		check(t)
		return
	}
	ctx, cancel := context.WithTimeout(t.Context(), consoleHelperLimit)
	defer cancel()
	command := exec.CommandContext(ctx, os.Args[0], "-test.run=^"+t.Name()+"$")
	command.Env = append(os.Environ(), childEnvironment+"=1")
	command.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NEW_CONSOLE}
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("console helper: %v, %s", err, output)
	}
}

// openConsole は、自分のコンソールの入力（CONIN$）か出力（CONOUT$）を開く。
func openConsole(t *testing.T, name string) *os.File {
	t.Helper()
	encoded, err := windows.UTF16PtrFromString(name)
	if err != nil {
		t.Fatal(err)
	}
	handle, err := windows.CreateFile(encoded, windows.GENERIC_READ|windows.GENERIC_WRITE,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil, windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	console := os.NewFile(uintptr(handle), name)
	t.Cleanup(func() { _ = console.Close() })
	return console
}

// readTypedCtrlZ は、自分のコンソールに a、Ctrl+Z、b を打ち、raw モードで読む。
func readTypedCtrlZ(t *testing.T) {
	input := openConsole(t, "CONIN$")
	state, err := term.MakeRaw(int(input.Fd()))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = term.Restore(int(input.Fd()), state) }()

	typeKeys(t, windows.Handle(input.Fd()), []keyEventRecord{
		{virtualKey: 'A', unicodeChar: 'a'},
		{virtualKey: 'Z', unicodeChar: 0x1a, controlKeyState: windows.LEFT_CTRL_PRESSED},
		{virtualKey: 'B', unicodeChar: 'b'},
	})
	typed := make([]byte, 3)
	if _, err := io.ReadFull(localterminal.RawInput(input), typed); err != nil {
		t.Fatalf("read %q: %v", typed, err)
	}
	if got := string(typed); got != "a\x1ab" {
		t.Fatalf("read %q, want a, Ctrl+Z and b", got)
	}
}

func typeKeys(t *testing.T, console windows.Handle, keys []keyEventRecord) {
	t.Helper()
	for index := range keys {
		keys[index].eventType = windows.KEY_EVENT
		keys[index].keyDown = 1
		keys[index].repeat = 1
	}
	var written uint32
	succeeded, _, err := windows.NewLazySystemDLL("kernel32.dll").NewProc("WriteConsoleInputW").Call(
		uintptr(console), uintptr(unsafe.Pointer(&keys[0])), uintptr(len(keys)), uintptr(unsafe.Pointer(&written)),
	)
	if succeeded == 0 || int(written) != len(keys) {
		t.Fatalf("WriteConsoleInputW wrote %d of %d keys: %v", written, len(keys), err)
	}
}
