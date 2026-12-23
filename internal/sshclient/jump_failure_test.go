package sshclient_test

import (
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"

	"sshc/internal/sshclient"
)

func TestAFailureAtAJumpHostNamesTheJumpHostBeforeTheReason(t *testing.T) {
	refused := refusedDial(t)
	failure := &sshclient.JumpHostError{Name: "jump", Hop: 1, Hops: 2, Err: refused}

	sentence := sshclient.FailureSentence(failure)
	if !strings.HasPrefix(sentence, "踏み台のjump（1/2）に接続できませんでした。") {
		t.Errorf("FailureSentence = %q, want it to start with the jump host and its hop", sentence)
	}
	if !strings.HasSuffix(sentence, sshclient.FailureSentence(refused)) {
		t.Errorf("FailureSentence = %q, want it to end with the reason %q", sentence, sshclient.FailureSentence(refused))
	}
	if got := sshclient.ClassifyConnectFailure(failure); got != sshclient.ConnectFailureRefused {
		t.Errorf("ClassifyConnectFailure = %v, want the reason of the jump host's failure", got)
	}
}

// 踏み台までは接続できているので、踏み台を名指さずに理由だけを出すと、このマシンから接続先への問題だと読む。
func TestAFailureBeyondAJumpHostNamesTheJumpHostAndItsReason(t *testing.T) {
	for _, example := range []struct {
		options  serverOptions
		want     sshclient.ConnectFailure
		sentence string
	}{
		{
			serverOptions{ProhibitDirectTCPIP: true}, sshclient.ConnectFailureForwardingProhibited,
			"踏み台のpelicanがTCP転送を許可していません。AllowTcpForwardingとPermitOpenを確認してください。",
		},
		{
			serverOptions{DirectTCPIPFailure: "Temporary failure in name resolution"}, sshclient.ConnectFailureHostNotFound,
			"踏み台のpelicanからosprey.testの名前を解決できません。HostNameを確認してください。",
		},
		{
			serverOptions{DirectTCPIPFailure: "Name does not resolve"}, sshclient.ConnectFailureHostNotFound,
			"踏み台のpelicanからosprey.testの名前を解決できません。HostNameを確認してください。",
		},
		{
			serverOptions{DirectTCPIPFailure: "Connection refused"}, sshclient.ConnectFailureRefused,
			"踏み台のpelicanからosprey.test:2222への接続を拒否されました。SSHサーバーの稼働状況とポート番号を確認してください。",
		},
		{
			serverOptions{DirectTCPIPFailure: "Connection timed out"}, sshclient.ConnectFailureTimedOut,
			"踏み台のpelicanからosprey.test:2222への接続に応答がありません。接続先の電源とネットワーク、ファイアウォールを確認してください。",
		},
		{
			serverOptions{DirectTCPIPFailure: "No route to host"}, sshclient.ConnectFailureHostUnreachable,
			"踏み台のpelicanからosprey.test:2222に到達できません。ネットワークと接続先の電源を確認してください。",
		},
		{
			serverOptions{DirectTCPIPFailure: "Too many open files"}, sshclient.ConnectFailureUnknown,
			"踏み台のpelicanからosprey.test:2222に接続できませんでした：Too many open files",
		},
	} {
		example.options.Password = "correct horse"
		server := newTestServer(t, example.options)
		jump := targetWith(server)
		jump.Alias = "pelican"
		target := sshclient.Target{
			Alias: "osprey", HostName: "osprey.test", Port: "2222", User: "ops",
			Methods: sshclient.DefaultMethods(), KnownHosts: testKnownHosts, Jump: []sshclient.Target{jump},
		}
		auth := sshclient.Auth{Password: func(sshclient.Target) (string, bool) { return "correct horse", true }}

		_, err := dialerFor(t, server, auth).Run(t.Context(), target, sshclient.Command{Line: "true"})
		if err == nil {
			t.Fatal("the connection succeeded")
		}
		if got := sshclient.FailureSentence(err); got != example.sentence {
			t.Errorf("FailureSentence = %q, want %q", got, example.sentence)
		}
		if got := sshclient.ClassifyConnectFailure(err); got != example.want {
			t.Errorf("%s: ClassifyConnectFailure = %v, want %v", example.sentence, got, example.want)
		}
	}
}

// セッションのチャンネルを断ったサーバーに、転送の設定を確認させない。
func TestARefusedSessionIsNotReportedAsProhibitedForwarding(t *testing.T) {
	refused := &ssh.OpenChannelError{Reason: ssh.Prohibited, Message: "open failed"}
	if got := sshclient.ClassifyConnectFailure(refused); got != sshclient.ConnectFailureUnknown {
		t.Errorf("ClassifyConnectFailure = %v, want an unknown failure", got)
	}
}
