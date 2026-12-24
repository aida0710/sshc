package sshclient_test

import (
	"errors"
	"slices"
	"strings"
	"testing"

	"sshc/internal/sshclient"
)

// expiredPasswordDialogue は、期限切れのパスワードでログインしたときに、Linux の PAM（pam_unix）が尋ねる問いである。
// OpenSSH の sshd は、PAM の知らせを次の問いの前の行に入れて送る。
var expiredPasswordDialogue = []keyboardExchange{
	{"Password: ", "expired"},
	{"You are required to change your password immediately (administrator enforced).\nCurrent password: ", "expired"},
	{"New password: ", "replacement"},
	{"Retype new password: ", "replacement"},
}

func TestAPasswordChangedWhileLoggingInIsTheOneOffered(t *testing.T) {
	server := newTestServer(t, serverOptions{KeyboardDialogue: expiredPasswordDialogue, OnShell: holdShell})
	process := openToAsk(t, dialerFor(t, server, sshclient.Auth{}), targetWith(server))
	for _, exchange := range expiredPasswordDialogue {
		readUntil(t, process, strings.TrimSpace(exchange.question[strings.LastIndex(exchange.question, "\n")+1:]))
		typeLine(t, process, exchange.answer)
	}
	drain(process)
	if err := awaitReady(process); err != nil {
		t.Fatal(err)
	}

	if typed, waiting := typedPassword(t, process); !waiting || typed.Password != "replacement" {
		t.Fatalf("offered to save %q (%v), want the new password", typed.Password, waiting)
	}
}

// 期限切れのパスワードは通っている。次の問いの前に「拒否された」と出すと、打ち直すものを間違える。
func TestTheQuestionsAfterAnExpiredPasswordDoNotCallItRejected(t *testing.T) {
	for _, test := range []struct {
		name    string
		auth    sshclient.Auth
		answers []string
	}{
		{"typed", sshclient.Auth{}, []string{"expired", "expired", "replacement", "replacement"}},
		{
			"saved",
			sshclient.Auth{Password: func(sshclient.Target) (string, bool) { return "expired", true }},
			[]string{"expired", "replacement", "replacement"},
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			server := newTestServer(t, serverOptions{KeyboardDialogue: expiredPasswordDialogue})
			prompt := &scriptedPrompter{answers: test.answers}

			if err := connect(t, server, targetWith(server), test.auth, prompt); err != nil {
				t.Fatal(err)
			}
			for _, asked := range prompt.asked {
				if strings.Contains(asked, "Permission denied") || strings.Contains(asked, "rejected") {
					t.Errorf("asked %q, which calls an accepted password rejected", asked)
				}
			}
		})
	}
}

// password 認証の答えとして新しいパスワードを求める方式には、x/crypto/ssh が対応していない。ライブラリの文（unexpected
// message type 60）をそのまま出すと、パスワードの期限が切れたことが分からない。
func TestAServerThatAsksForANewPasswordIsSaidToHaveAnExpiredPassword(t *testing.T) {
	server := newTestServer(t, serverOptions{AsksForNewPassword: true})
	process := openToAsk(t, dialerFor(t, server, sshclient.Auth{}), targetWith(server))
	readUntil(t, process, "Badge number:")
	typeLine(t, process, "1234")
	readUntil(t, process, "Password for ")
	typeLine(t, process, "expired")
	drain(process)

	err := awaitReady(process)
	if err == nil {
		t.Fatal("the connection opened with an expired password")
	}
	want := "パスワードの有効期限が切れています。sshcでは変更できません。sshで一度接続して変更してから、接続し直してください。"
	if sentence := sshclient.FailureSentence(err); sentence != want {
		t.Errorf("sentence = %q, want %q", sentence, want)
	}
	if !strings.HasPrefix(err.Error(), "the password has expired") {
		t.Errorf("Ready = %v, want the reason in the words of sshc", err)
	}
	// 新しいパスワードに変えるまで、つなぎ直しても同じ理由で断られる。
	if !errors.Is(err, sshclient.ErrAuthenticationRejected) {
		t.Errorf("Ready = %v, want an authentication rejection", err)
	}
	if _, waiting := typedPassword(t, process); waiting {
		t.Error("the expired password is offered to be saved")
	}
}

func TestTheSavedPasswordIsNotSentAsANewPassword(t *testing.T) {
	for _, question := range []string{
		"New password: ", "Enter new UNIX password: ", "Retype new password: ", "Re-enter password: ",
		"新しいパスワード: ", "新しいパスワードを再入力してください: ",
	} {
		t.Run(question, func(t *testing.T) {
			server := newTestServer(t, serverOptions{KeyboardDialogue: []keyboardExchange{{question, "replacement"}}})
			prompt := &scriptedPrompter{answers: []string{"replacement"}}
			auth := sshclient.Auth{Password: func(sshclient.Target) (string, bool) { return "expired", true }}

			if err := connect(t, server, targetWith(server), auth, prompt); err != nil {
				t.Fatal(err)
			}
			if sent := slices.Concat(server.KeyboardAnswers()...); slices.Contains(sent, "expired") {
				t.Errorf("the server received %q, want the saved password kept back", sent)
			}
		})
	}
}

// 保存済みのパスワードを送らないのは、新しいパスワードの問いだけである。知らせの行や接続先の名前にある new は、問いの
// 言葉ではない。
func TestTheSavedPasswordIsStillSentWhenNewIsNotPartOfTheQuestion(t *testing.T) {
	for _, question := range []string{
		"There were new failed logins.\nPassword: ", "ops@new-dunlin's password: ", "Password for ops@confirm.example: ",
	} {
		t.Run(question, func(t *testing.T) {
			server := newTestServer(t, serverOptions{KeyboardDialogue: []keyboardExchange{{question, "hunter2"}}})
			auth := sshclient.Auth{Password: func(sshclient.Target) (string, bool) { return "hunter2", true }}
			prompt := &scriptedPrompter{}

			if err := connect(t, server, targetWith(server), auth, prompt); err != nil || len(prompt.asked) != 0 {
				t.Fatalf("connect = %v, asked %q, want the saved password sent", err, prompt.asked)
			}
		})
	}
}
