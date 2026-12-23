package sshclient_test

import (
	"context"
	"io"
	"net"
	"testing"

	"sshc/internal/sshclient"
)

// answeringPort は、つないできた相手から1行読み、answer を書いて閉じるポートである。
func answeringPort(t *testing.T, answer string) (host, port string) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			_, _ = conn.Read(make([]byte, 256))
			_, _ = io.WriteString(conn, answer)
			_ = conn.Close()
		}
	}()
	host, port, err = net.SplitHostPort(listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	return host, port
}

func connectToPort(t *testing.T, answer string) error {
	t.Helper()
	host, port := answeringPort(t, answer)
	auth := sshclient.Auth{Password: func(sshclient.Target) (string, bool) { return "correct horse", true }}
	target := sshclient.Target{
		Alias: "dunlin", HostName: host, Port: port, User: "ops",
		Methods: sshclient.DefaultMethods(), KnownHosts: testKnownHosts,
	}
	_, err := sshclient.Dialer{Auth: auth}.Run(context.Background(), target, sshclient.Command{Line: "true"})
	if err == nil {
		t.Fatal("the connection succeeded")
	}
	return err
}

func TestAPortThatIsNotAnSSHServerAsksToCheckThePortNumber(t *testing.T) {
	const want = "SSHサーバーの応答を受け取る前に切断されました。ポート番号と、接続先のSSHサーバーの状態を確認してください。"
	longLine := make([]byte, 400)
	for index := range longLine {
		longLine[index] = 'x'
	}
	for name, answer := range map[string]string{
		"a port that closes at once": "",
		"a web server":               "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n",
		"a long line":                string(longLine),
		"a line that mentions SSH":   "this is not SSH-2.0\r\n",
	} {
		err := connectToPort(t, answer)
		if got := sshclient.FailureSentence(err); got != want {
			t.Errorf("%s: FailureSentence = %q (%v), want %q", name, got, err, want)
		}
		if got := sshclient.ClassifyConnectFailure(err); got != sshclient.ConnectFailureClosedBeforeGreeting {
			t.Errorf("%s: ClassifyConnectFailure = %v", name, got)
		}
	}
}

// SSH サーバーだと分かったあとの切断では、ポート番号は合っている。
func TestASSHServerThatHangsUpAfterItsGreetingIsNotReportedAsAWrongPort(t *testing.T) {
	for _, greeting := range []string{"SSH-2.0-dunlin\r\n", "welcome\r\nSSH-2.0-dunlin\r\n"} {
		err := connectToPort(t, greeting)
		if got := sshclient.ClassifyConnectFailure(err); got != sshclient.ConnectFailureClosed {
			t.Errorf("%q: ClassifyConnectFailure(%v) = %v, want a server that closed the connection", greeting, err, got)
		}
	}
}
