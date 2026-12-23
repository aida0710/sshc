package sshclient_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"

	"sshc/internal/keys"
	"sshc/internal/sshclient"
)

// runSentence は、尋ねない接続（`sshc run` と同じ）を試し、失敗をユーザーに見せる文で返す。
func runSentence(t *testing.T, dialer sshclient.Dialer, target sshclient.Target) string {
	t.Helper()
	_, err := dialer.Run(context.Background(), target, sshclient.Command{Line: "true"})
	if err == nil {
		t.Fatal("the connection succeeded")
	}
	return sshclient.FailureSentence(err)
}

// 鍵を使えなかった失敗を「鍵がありません」とまとめると、ある鍵を探すことになる。
func TestTheFailureSaysWhyEachKeyCouldNotBeUsed(t *testing.T) {
	home := t.TempDir()
	locked, lockedKey := writeKey(t, home, "id_locked", []byte("correct horse"))
	unsaved, _ := writeKey(t, home, "id_unsaved", []byte("correct horse"))
	missing := filepath.Join(home, "id_missing")
	broken := filepath.Join(home, "id_broken")
	if err := os.WriteFile(broken, []byte("not a key\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	publicOnly := filepath.Join(home, "id_agent.pub")
	writePublicHalf(t, publicOnly, newHostKey(t))
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{lockedKey.PublicKey()}})
	auth := sshclient.Auth{Home: home, Stored: func(path string) (string, bool) { return "wrong horse", path == locked }}

	const (
		wrongPassphrase = "秘密鍵 ~/id_locked のパスフレーズが違います。"
		notFound        = "秘密鍵 ~/id_missing が見つかりません。IdentityFileを確認してください。"
	)
	for _, test := range []struct {
		name  string
		paths []string
		want  string
	}{
		{"a saved passphrase that is wrong", []string{locked}, wrongPassphrase},
		{"a passphrase nobody can be asked for", []string{unsaved}, "秘密鍵 ~/id_unsaved のパスフレーズが必要です。"},
		{"a file that is not there", []string{missing}, notFound},
		{"a file that is not a key", []string{broken}, "~/id_broken を鍵のファイルとして読み込めません。IdentityFileを確認してください。"},
		{
			"a public key whose private key nobody holds",
			[]string{publicOnly},
			"~/id_agent.pub は公開鍵のファイルです。対応する秘密鍵をssh-agentに追加するか、IdentityFileに秘密鍵を指定してください。",
		},
		{"more than one key", []string{missing, locked}, notFound + wrongPassphrase},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := runSentence(t, dialerFor(t, server, auth), targetWith(server, test.paths...)); got != test.want {
				t.Errorf("sentence = %q, want %q", got, test.want)
			}
		})
	}
}

func TestARejectionAlsoNamesTheKeysThatWereNeverTried(t *testing.T) {
	home := t.TempDir()
	refused, _ := writeKey(t, home, "id_refused", nil)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{newHostKey(t).PublicKey()}})

	got := runSentence(t, dialerFor(t, server, sshclient.Auth{Home: home}), targetWith(server, refused, filepath.Join(home, "id_missing")))

	want := "認証に失敗しました。サーバーが受け付ける方式：publickey。" +
		"秘密鍵 ~/id_missing が見つかりません。IdentityFileを確認してください。"
	if got != want {
		t.Errorf("sentence = %q, want %q", got, want)
	}
}

// ssh-agent が署名を断ったときに「認証に失敗しました」とだけ出すと、サーバーの側を調べることになる。
func TestTheFailureSaysThatTheAgentRefusedToSign(t *testing.T) {
	keyring, agentKey := agentKeyring(t)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{agentKey.PublicKey()}})

	got := runSentence(t, dialerFor(t, server, sshclient.Auth{Agent: pipeAgent{keyring: refusingAgent{keyring}}}), targetWith(server))

	want := "ssh-agentが鍵 " + ssh.FingerprintSHA256(agentKey.PublicKey()) + " の署名を拒否しました。"
	if got != want {
		t.Errorf("sentence = %q, want %q", got, want)
	}
}

// 隣の .pub が別の鍵のものだと、サーバーが受け付けた公開鍵では署名できない。
func TestTheFailureSaysThatTheKeyDoesNotMatchThePublicKeyBesideIt(t *testing.T) {
	hidden := filepath.Join(t.TempDir(), "id_dunlin")
	writeEncryptedPEM(t, hidden, "correct horse")
	_, otherKey := writeKey(t, t.TempDir(), "other", nil)
	writePublicHalf(t, hidden+".pub", otherKey)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{otherKey.PublicKey()}})

	err := connect(t, server, targetWith(server, hidden), sshclient.Auth{}, &scriptedPrompter{answers: []string{"correct horse"}})
	if sentence := sshclient.FailureSentence(err); !strings.Contains(sentence, "一致しません") || !strings.Contains(sentence, hidden) {
		t.Errorf("sentence = %q, want it to name the key whose .pub belongs to another key", sentence)
	}
}

func TestAConnectionWithoutAnyKeyStillSaysThatNoneIsAvailable(t *testing.T) {
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{newHostKey(t).PublicKey()}})

	got := runSentence(t, dialerFor(t, server, sshclient.Auth{Agent: unreachableAgent{}}), targetWith(server))

	if want := "利用できる秘密鍵またはssh-agentの鍵がありません。ssh-agentの鍵を読み取れませんでした。"; got != want {
		t.Errorf("sentence = %q, want %q", got, want)
	}
}

// 鍵が多すぎて切られた接続は、鍵やパスワードを直しても通らない。指定した鍵だけを試すようにすると通る。
func TestADisconnectionForTooManyKeysSaysHowToLimitThem(t *testing.T) {
	directory := t.TempDir()
	first, _ := writeKey(t, directory, "first", nil)
	second, _ := writeKey(t, directory, "second", nil)
	third, _ := writeKey(t, directory, "third", nil)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{newHostKey(t).PublicKey()}, MaxAuthTries: 2})

	got := runSentence(t, dialerFor(t, server, sshclient.Auth{Agent: agentHolding(t, "", first, second, third)}), targetWith(server))

	if !strings.Contains(got, "IdentitiesOnly yes") || !strings.Contains(got, "IdentityFile") {
		t.Errorf("sentence = %q, want it to say how to limit the keys", got)
	}
}

// 同じ問いが黙って出直すと、打ち間違えたのか、打った文字が届かなかったのかが分からない。
func TestAWrongPassphraseIsCalledWrongBeforeAskingAgain(t *testing.T) {
	path, signer := writeKey(t, t.TempDir(), "id_ed25519", []byte("correct horse"))
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{signer.PublicKey()}})
	question := "Enter passphrase for key '" + path + "': "

	t.Run("typed", func(t *testing.T) {
		prompt := &scriptedPrompter{answers: []string{"no", "correct horse"}}
		if err := connect(t, server, targetWith(server, path), sshclient.Auth{}, prompt); err != nil {
			t.Fatal(err)
		}
		if want := []string{question, "Bad passphrase, try again. " + question}; strings.Join(prompt.secretly, "|") != strings.Join(want, "|") {
			t.Errorf("asked = %q, want %q", prompt.secretly, want)
		}
	})
	t.Run("saved", func(t *testing.T) {
		prompt := &scriptedPrompter{answers: []string{"correct horse"}}
		auth := sshclient.Auth{Stored: func(string) (string, bool) { return "what it used to be", true }}
		if err := connect(t, server, targetWith(server, path), auth, prompt); err != nil {
			t.Fatal(err)
		}
		if want := "Saved passphrase did not unlock this key. " + question; len(prompt.secretly) != 1 || prompt.secretly[0] != want {
			t.Errorf("asked = %q, want %q", prompt.secretly, want)
		}
	})
}

// 画面の一覧と自動再接続は、パスフレーズの理由を鍵が無いことと見分ける。
func TestAWrongPassphraseIsToldApartFromAMissingKey(t *testing.T) {
	home := t.TempDir()
	locked, signer := writeKey(t, home, "id_locked", []byte("correct horse"))
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{signer.PublicKey()}})
	prompt := &scriptedPrompter{answers: []string{"no", "still no", "nope"}}

	err := connect(t, server, targetWith(server, locked), sshclient.Auth{}, prompt)

	if !errors.Is(err, keys.ErrWrongPassphrase) || !errors.Is(err, sshclient.ErrNoIdentity) {
		t.Errorf("connect = %v, want both ErrWrongPassphrase and ErrNoIdentity", err)
	}
}
