package sshclient_test

import (
	"errors"
	"path/filepath"
	"testing"

	"golang.org/x/crypto/ssh"

	"sshc/internal/sshclient"
)

// Ctrl-C は「この接続をやめる」であり、「次の鍵か方式を尋ねてほしい」ではない。
func TestCancellingOneQuestionEndsTheAuthentication(t *testing.T) {
	directory := t.TempDir()
	first, firstKey := writeKey(t, directory, "first", []byte("correct horse"))
	second, secondKey := writeKey(t, directory, "second", []byte("correct horse"))
	hidden, hiddenToo := filepath.Join(directory, "hidden"), filepath.Join(directory, "hidden-too")
	hiddenKey := writeEncryptedPEM(t, hidden, "correct horse")
	hiddenTooKey := writeEncryptedPEM(t, hiddenToo, "correct horse")
	accepted := []ssh.PublicKey{firstKey.PublicKey(), secondKey.PublicKey(), hiddenKey.PublicKey(), hiddenTooKey.PublicKey()}

	for _, test := range []struct {
		name    string
		paths   []string
		methods []string
	}{
		{"the passphrase of the first key", []string{first, second}, []string{"publickey", "password", "keyboard-interactive"}},
		{"the passphrase of a key that hides its public half", []string{hidden, hiddenToo}, []string{"publickey", "password"}},
		{"the password", nil, []string{"password", "keyboard-interactive"}},
		{"a question of the server", nil, []string{"keyboard-interactive", "password"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			server := newTestServer(t, serverOptions{
				AcceptKeys: accepted, Password: "hunter2", Keyboard: map[string]string{"Password: ": "hunter2"},
			})
			target := targetWith(server, test.paths...)
			target.Methods = sshclient.DefaultMethods()
			target.Methods.Preferred = test.methods
			prompt := &scriptedPrompter{}

			err := connect(t, server, target, sshclient.Auth{}, prompt)

			if !errors.Is(err, sshclient.ErrPromptAborted) {
				t.Errorf("connect = %v, want ErrPromptAborted", err)
			}
			if len(prompt.asked) != 1 {
				t.Errorf("asked %d times: %q, want once", len(prompt.asked), prompt.asked)
			}
		})
	}
}
