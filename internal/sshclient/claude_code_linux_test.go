//go:build linux

package sshclient_test

import (
	"context"
	"encoding/base64"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/creack/pty"
	"golang.org/x/crypto/ssh"

	"sshc/internal/claudecode"
	"sshc/internal/procstat"
	"sshc/internal/sshclient"
	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// 接続先の Claude Code は、このマシンのプロセスで見立てる。テストのサーバーは SFTP をこのマシンのファイルで答える
// ので、/proc もこのマシンのものを読む。

const remoteSessionID = "0f0e0d0c-1111-2222-3333-444455556666"

// startTerminalProgram は、PTY を持ち、その前面のプロセスグループの先頭になるプロセスを起動し、その番号と
// /proc/<pid>/stat を返す。
func startTerminalProgram(t *testing.T) (int, procstat.Stat) {
	t.Helper()
	command := exec.Command("sleep", "600")
	terminalFile, err := pty.Start(command)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = command.Process.Kill()
		_ = command.Wait()
		_ = terminalFile.Close()
	})
	id := command.Process.Pid
	var stat procstat.Stat
	// 子が PTY を自分のもの（TIOCSCTTY）にするまでは、前面のグループが決まっていない。
	testwait.Until(t, func() bool {
		line, err := os.ReadFile(filepath.Join("/proc", strconv.Itoa(id), "stat"))
		if err != nil {
			return false
		}
		parsed, ok := procstat.Parse(string(line))
		stat = parsed
		return ok && parsed.Field(procstat.TerminalForegroundGroup) == strconv.Itoa(id)
	})
	return id, stat
}

func writeRemoteFile(t *testing.T, path string, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestSessionReadsClaudeCodeOnTheRemoteWithOneProbeAndOneSFTPChannel(t *testing.T) {
	folder := t.TempDir()
	configDirectory, cacheDirectory := filepath.Join(folder, "claude"), filepath.Join(folder, "cache")
	claudeCode, stat := startTerminalProgram(t)
	writeRemoteFile(t, filepath.Join(configDirectory, "sessions", strconv.Itoa(claudeCode)+".json"),
		`{"pid":`+strconv.Itoa(claudeCode)+`,"sessionId":"`+remoteSessionID+`","procStart":"`+stat.Field(procstat.StartTime)+`"}`)
	writeRemoteFile(t, filepath.Join(configDirectory, "projects", "-work-pelican", remoteSessionID+".jsonl"),
		`{"type":"user","uuid":"u1","message":{"content":"deploy dunlin"}}`+"\n")
	// 特定のスクリプトの出力の形（remote_foreground_probe.sh）。シェルがそのまま Claude Code になった形にする。
	probe := strings.Join([]string{
		"sshc-foreground-probe", "shells", "1", "shell", strconv.Itoa(claudeCode), strconv.Itoa(claudeCode),
		"process", strconv.Itoa(claudeCode), stat.Field(procstat.StartTime),
		"CLAUDE_CONFIG_DIR=" + configDirectory, "XDG_CACHE_HOME=" + cacheDirectory, "end", "",
	}, "\x00")

	shellEnds := make(chan struct{})
	t.Cleanup(func() { close(shellEnds) })
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		ServeSFTP:  true,
		OnShell:    func(ssh.Channel) { <-shellEnds },
		AnswerExec: func(command string) (string, uint32, bool) {
			return probe, 0, command == "exec sh -s"
		},
	})
	dialer := dialerFor(t, server, sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }})
	process := openForTest(t, dialer, targetWith(server, path))
	go func() { _, _ = io.Copy(io.Discard, process) }()
	<-process.(terminal.Readier).Ready()
	if err := process.(terminal.Readier).ReadyErr(); err != nil {
		t.Fatal(err)
	}

	finder, ok := process.(terminal.ClaudeCodeFinder)
	if !ok {
		t.Fatal("an SSH session does not find Claude Code on the remote")
	}
	var foreground claudecode.Foreground
	for range 3 {
		var err error
		foreground, err = finder.ForegroundClaudeCode(context.Background())
		if err != nil {
			t.Fatalf("ForegroundClaudeCode() = %v", err)
		}
		conversation, err := foreground.Transcript.ReadConversation()
		if err != nil || len(conversation.Entries) != 1 || conversation.Entries[0].Text != "deploy dunlin" {
			t.Fatalf("conversation = %+v, %v", conversation, err)
		}
	}
	probes := 0
	for _, command := range server.Commands() {
		if command == "exec sh -s" {
			probes++
		}
	}
	// 2回目からは、シェルと Claude Code の /proc/<pid>/stat を SFTP で読んで確かめる。読めなければ特定し直す。
	if probes != 1 || server.SFTPOpened() != 1 {
		t.Fatalf("probes = %d, SFTP channels = %d; want one of each", probes, server.SFTPOpened())
	}

	attachedImages, err := process.(terminal.ClaudeCodeImageFolderFinder).ClaudeCodeAttachedImages(context.Background())
	if err != nil {
		t.Fatalf("ClaudeCodeAttachedImages() = %v", err)
	}
	image, err := attachedImages.Save(onePixelPNG(t))
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(image) != filepath.Join(cacheDirectory, "sshc", "attached-images") {
		t.Fatalf("image = %q", image)
	}
	for path, mode := range map[string]os.FileMode{image: 0o600, filepath.Dir(image): 0o700, filepath.Join(cacheDirectory, "sshc"): 0o700} {
		info, err := os.Stat(path)
		if err != nil || info.Mode().Perm() != mode {
			t.Fatalf("%s: mode = %v, %v; want %v", path, info.Mode().Perm(), err, mode)
		}
	}
}

func TestSessionReadsTheProgramInFrontOfTheRemoteShellForItsTitle(t *testing.T) {
	shell, _ := startTerminalProgram(t)
	probe := strings.Join([]string{
		"sshc-foreground-probe", "shells", "1", "shell", strconv.Itoa(shell), strconv.Itoa(shell), "end", "",
	}, "\x00")
	shellEnds := make(chan struct{})
	t.Cleanup(func() { close(shellEnds) })
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		ServeSFTP:  true,
		OnShell:    func(ssh.Channel) { <-shellEnds },
		AnswerExec: func(command string) (string, uint32, bool) {
			return probe, 0, command == "exec sh -s"
		},
	})
	dialer := dialerFor(t, server, sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }})
	process := openForTest(t, dialer, targetWith(server, path))
	go func() { _, _ = io.Copy(io.Discard, process) }()
	<-process.(terminal.Readier).Ready()
	if err := process.(terminal.Readier).ReadyErr(); err != nil {
		t.Fatal(err)
	}

	reporter, ok := process.(terminal.ForegroundReporter)
	if !ok {
		t.Fatal("an SSH session does not read the program in front of the remote shell")
	}
	var program terminal.ForegroundProgram
	testwait.Until(t, func() bool {
		var known bool
		program, known = reporter.ForegroundProgram()
		return known
	})
	if !program.AtPrompt || program.Name != "sleep" || program.Shell != "sleep" || program.Directory == "" {
		t.Fatalf("program = %+v", program)
	}
}

func TestClosedSessionDoesNotLookForClaudeCode(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{public}, ServeSFTP: true})
	dialer := dialerFor(t, server, sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }})
	process := openForTest(t, dialer, targetWith(server, path))
	go func() { _, _ = io.Copy(io.Discard, process) }()
	<-process.(terminal.Readier).Ready()
	_ = process.Close()
	if _, err := process.(terminal.ClaudeCodeFinder).ForegroundClaudeCode(context.Background()); !errors.Is(err, claudecode.ErrNoTranscript) {
		t.Fatalf("ForegroundClaudeCode() = %v, want ErrNoTranscript", err)
	}
	if server.SFTPOpened() != 0 || len(server.Commands()) != 0 {
		t.Fatalf("SFTP channels = %d, commands = %q; want none", server.SFTPOpened(), server.Commands())
	}
}

func onePixelPNG(t *testing.T) []byte {
	t.Helper()
	contents, err := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")
	if err != nil {
		t.Fatal(err)
	}
	return contents
}
