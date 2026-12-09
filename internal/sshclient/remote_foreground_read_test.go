package sshclient

import (
	"context"
	"io"
	"io/fs"
	"strings"
	"sync/atomic"
	"testing"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// procFiles は、接続先の /proc を、パスごとの中身で見立てる。
type procFiles struct {
	contents map[string]string
	links    map[string]string
}

func (f procFiles) Open(path string) (io.ReadCloser, error) {
	contents, ok := f.contents[path]
	if !ok {
		return nil, fs.ErrNotExist
	}
	return io.NopCloser(strings.NewReader(contents)), nil
}

func (f procFiles) ReadLink(path string) (string, error) {
	link, ok := f.links[path]
	if !ok {
		return "", fs.ErrNotExist
	}
	return link, nil
}

// fakeProc は、/proc/<pid>/stat の1行に書くプロセス1つである。
type fakeProc struct {
	id, name, group, foreground, start string
}

// stat は、/proc/<pid>/stat の1行を作る。
func (p fakeProc) stat() string {
	// 欄の並びは proc(5) のとおり。プロセスグループは5番目、前面のグループは8番目、開始の値は22番目である。
	return p.id + " (" + p.name + ") S 1 " + p.group + " " + p.group + " 34816 " + p.foreground +
		" 0 0 0 0 0 0 0 0 0 20 0 1 0 " + p.start + " 0"
}

func TestShellAtThePromptOnTheRemoteIsReadWithItsFolderUnderTheHome(t *testing.T) {
	files := procFiles{
		contents: map[string]string{"/proc/4100/stat": fakeProc{"4100", "bash", "4100", "4100", "900"}.stat()},
		links:    map[string]string{"/proc/4100/cwd": "/home/r100/src"},
	}
	reading, known := readRemoteFront(files, 4100, "/home/r100")
	program := reading.program
	if !known || !program.AtPrompt || program.Name != "bash" || program.Shell != "bash" || program.Directory != "~/src" {
		t.Fatalf("reading = %+v, %v", program, known)
	}
}

func TestScriptRunningOnTheRemoteIsNamedAfterItself(t *testing.T) {
	files := procFiles{
		contents: map[string]string{
			"/proc/4100/stat":    fakeProc{"4100", "bash", "4100", "4200", "900"}.stat(),
			"/proc/4200/stat":    fakeProc{"4200", "python3", "4200", "4200", "1200"}.stat(),
			"/proc/4200/cmdline": "/usr/bin/python3\x00/home/r100/.local/bin/yt-dlp\x00-x\x00",
		},
		links: map[string]string{"/proc/4200/cwd": "/srv/media"},
	}
	reading, known := readRemoteFront(files, 4100, "/home/r100")
	program := reading.program
	if !known || program.AtPrompt || program.Group != 4200 || program.Name != "yt-dlp" || program.Shell != "bash" ||
		program.Directory != "/srv/media" || reading.start != "1200" {
		t.Fatalf("reading = %+v (start %q), %v", program, reading.start, known)
	}
}

func TestPipelineWhoseFirstCommandEndedOnTheRemoteIsNamedAfterTheShell(t *testing.T) {
	files := procFiles{
		contents: map[string]string{"/proc/4100/stat": fakeProc{"4100", "bash", "4100", "4300", "900"}.stat()},
		links:    map[string]string{"/proc/4100/cwd": "/home/r100/src"},
	}
	reading, known := readRemoteFront(files, 4100, "/home/r100")
	program := reading.program
	if !known || program.AtPrompt || program.Name != "bash" || program.Directory != "~/src" {
		t.Fatalf("reading = %+v, %v; want the shell's name and folder", program, known)
	}
}

func TestRemoteForegroundIsReadInTheBackgroundAndKeptWhileItIsFresh(t *testing.T) {
	var foreground remoteForeground
	var reads atomic.Int32
	read := func(context.Context) (remoteFrontReading, bool) {
		reads.Add(1)
		return remoteFrontReading{program: terminal.ForegroundProgram{Group: 4200, Name: "vim"}, start: "1200"}, true
	}
	if _, known := foreground.current(read); known {
		t.Fatal("the foreground was known before it was read")
	}
	var program terminal.ForegroundProgram
	testwait.Until(t, func() bool {
		var known bool
		program, known = foreground.current(read)
		return known
	})
	if program.Name != "vim" || program.ObservedAt.IsZero() {
		t.Fatalf("program = %+v", program)
	}
	if count := reads.Load(); count != 1 {
		t.Fatalf("reads = %d, want one while the value is fresh", count)
	}
}

func TestRemoteHomeIsReadOnceAndThenToldWithoutReadingAgain(t *testing.T) {
	var foreground remoteForeground
	reads := 0
	read := func() string {
		reads++
		return "/home/dev"
	}
	if home := foreground.knownHome(); home != "" {
		t.Fatalf("home before it was read = %q", home)
	}
	if home := foreground.homeOr(read); home != "/home/dev" {
		t.Fatalf("home = %q", home)
	}
	if home := foreground.homeOr(read); home != "/home/dev" || reads != 1 {
		t.Fatalf("home = %q after %d reads, want it read once", home, reads)
	}
	if home := foreground.knownHome(); home != "/home/dev" {
		t.Fatalf("home told to the list = %q", home)
	}
}
