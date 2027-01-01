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
)

// consoleHelperLimit は、コンソールを持つ子プロセスが打鍵を読み終えるまで待つ上限である。
// 打鍵が読めないと子は待ち続けるので、ここで止めて失敗にする。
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
	const childEnvironment = "SSHC_TEST_RAW_CONSOLE_INPUT"
	if os.Getenv(childEnvironment) == "1" {
		readTypedCtrlZ(t)
		return
	}
	ctx, cancel := context.WithTimeout(t.Context(), consoleHelperLimit)
	defer cancel()
	command := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestRawInputReadsCtrlZFromAWindowsConsoleAndKeepsReading$")
	command.Env = append(os.Environ(), childEnvironment+"=1")
	// CI のサービスのセッションではプロセスの中からコンソールを作れないが、
	// CREATE_NEW_CONSOLE で起動した子には Windows がコンソールを作る。
	command.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NEW_CONSOLE}
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("console helper: %v, %s", err, output)
	}
}

// readTypedCtrlZ は、自分のコンソールに a、Ctrl+Z、b を打ち、raw モードで読む。
func readTypedCtrlZ(t *testing.T) {
	name, err := windows.UTF16PtrFromString("CONIN$")
	if err != nil {
		t.Fatal(err)
	}
	console, err := windows.CreateFile(name, windows.GENERIC_READ|windows.GENERIC_WRITE,
		windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil, windows.OPEN_EXISTING, 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	input := os.NewFile(uintptr(console), "CONIN$")
	defer func() { _ = input.Close() }()
	state, err := term.MakeRaw(int(input.Fd()))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = term.Restore(int(input.Fd()), state) }()

	typeKeys(t, console, []keyEventRecord{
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
