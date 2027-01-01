package sshclient

import (
	"bytes"
	"errors"
	"io"
	"testing"
)

func TestInputBufferWipesConsumedBytesFromItsBackingArray(t *testing.T) {
	buffer := NewInputBuffer()
	secret := []byte("hunter2\n")
	if _, err := buffer.Write(secret); err != nil {
		t.Fatal(err)
	}
	backing := buffer.data[:cap(buffer.data)]
	out := make([]byte, len(secret))
	if _, err := buffer.Read(out); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(out, secret) {
		t.Fatalf("read %q", out)
	}
	// The reader got the password; the buffer must not keep a second copy.
	if bytes.Contains(backing, []byte("hunter2")) {
		t.Fatal("the consumed password is still in the buffer's backing array")
	}
}

func TestInputBufferWipesThePasswordItMovesToALargerBackingArray(t *testing.T) {
	buffer := NewInputBuffer()
	if _, err := buffer.Write([]byte("hunter2")); err != nil {
		t.Fatal(err)
	}
	backing := buffer.data[:cap(buffer.data)]
	if _, err := buffer.Write([]byte("\recho after-auth\r")); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(backing, []byte("hunter2")) {
		t.Fatal("the password is still in the backing array the buffer grew out of")
	}
}

func TestInputPastWhatAConnectedShellMayLeaveUnreadIsRefusedWhole(t *testing.T) {
	buffer := NewInputBuffer()
	buffer.enablePromptGate()
	buffer.markUsable()
	unread := bytes.Repeat([]byte("x"), maxShellInputBacklog-1)
	if _, err := buffer.Write(unread); err != nil {
		t.Fatal(err)
	}
	if written, err := buffer.Write([]byte("ls")); written != 0 || !errors.Is(err, errShellInputBacklogFull) {
		t.Fatalf("Write = %d, %v, want the whole input refused", written, err)
	}

	drained := make([]byte, len(unread))
	if _, err := io.ReadFull(buffer, drained); err != nil {
		t.Fatal(err)
	}
	if _, err := buffer.Write([]byte("pwd")); err != nil {
		t.Fatalf("Write after the shell caught up = %v", err)
	}
	next := make([]byte, len("pwd"))
	if _, err := io.ReadFull(buffer, next); err != nil || string(next) != "pwd" {
		t.Fatalf("next input = %q, %v, want %q", next, err, "pwd")
	}
}
