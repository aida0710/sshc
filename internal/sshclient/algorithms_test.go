package sshclient_test

import (
	"context"
	"errors"
	"io"
	"net"
	"strings"
	"testing"

	"golang.org/x/crypto/ssh"

	"sshc/internal/connectionlog"
	"sshc/internal/sshclient"
)

const algorithmTestPassword = "correct horse"

// targetWithSettings は、設定に settings を書いた接続先 dunlin を組み立てる。
func targetWithSettings(t *testing.T, settings map[string]string) sshclient.Target {
	t.Helper()
	entries := map[string][]string{"hostname": {"192.0.2.9"}, "user": {"ops"}}
	for keyword, value := range settings {
		entries[keyword] = []string{value}
	}
	target, err := sshclient.NewTarget("dunlin", resolverFor(map[string]map[string][]string{"dunlin": entries}), testFacts)
	if err != nil {
		t.Fatal(err)
	}
	return target
}

// probeWithSettings は、設定に settings を書いた接続先として server へ接続し、認証まで試す。
func probeWithSettings(t *testing.T, server *testServer, settings map[string]string) error {
	t.Helper()
	settings["hostname"], settings["port"] = server.Host(), server.Port()
	target := targetWithSettings(t, settings)
	target.KnownHosts = testKnownHosts
	auth := sshclient.Auth{Password: func(sshclient.Target) (string, bool) { return algorithmTestPassword, true }}
	_, err := dialerFor(t, server, auth).Probe(context.Background(), target)
	return err
}

func noticeDetail(target sshclient.Target, keyword string) (string, bool) {
	for _, notice := range target.Notices {
		if notice.Keyword == keyword {
			return notice.Detail, true
		}
	}
	return "", false
}

// 古いネットワーク機器のように、既定では提示しない方式しか持たないサーバーである。
func TestAnAlgorithmWrittenInTheConfigurationReachesAServerThatHasNoOther(t *testing.T) {
	for _, example := range []struct {
		server  ssh.Algorithms
		keyword string
		written string
	}{
		{ssh.Algorithms{KeyExchanges: []string{"diffie-hellman-group1-sha1"}}, "kexalgorithms", "+diffie-hellman-group1-sha1"},
		{ssh.Algorithms{Ciphers: []string{"aes128-cbc"}}, "ciphers", "+aes128-cbc"},
		{ssh.Algorithms{Ciphers: []string{"3des-cbc"}}, "ciphers", "aes256-ctr,3des-cbc"},
		{ssh.Algorithms{Ciphers: []string{"aes128-cbc"}, MACs: []string{"hmac-sha2-256-etm@openssh.com"}}, "ciphers", "+aes128-cbc"},
		{ssh.Algorithms{Ciphers: []string{"aes128-ctr"}, MACs: []string{"hmac-sha1-96"}}, "macs", "^hmac-sha1-96"},
	} {
		server := newTestServer(t, serverOptions{Password: algorithmTestPassword, Algorithms: example.server})
		if err := probeWithSettings(t, server, map[string]string{example.keyword: example.written}); err != nil {
			t.Errorf("%s %s: %v", example.keyword, example.written, err)
		}
	}
}

// 256ビットの曲線より、384ビット以上の曲線を先に使う。持っていないサーバーへも、持っている方式で接続する。
func TestWithoutKexAlgorithmsALargerCurveIsPreferredWhenTheServerHasOne(t *testing.T) {
	for _, example := range []struct {
		server     []string
		negotiated string
	}{
		{[]string{"curve25519-sha256", "ecdh-sha2-nistp384"}, "ecdh-sha2-nistp384"},
		{[]string{"curve25519-sha256"}, "curve25519-sha256"},
	} {
		server := newTestServer(t, serverOptions{
			Password: algorithmTestPassword, Algorithms: ssh.Algorithms{KeyExchanges: example.server},
		})
		auth := sshclient.Auth{Password: func(sshclient.Target) (string, bool) { return algorithmTestPassword, true }}
		process := openWithLog(t, dialerFor(t, server, auth), targetWith(server), connectionlog.Detailed)
		output, err := io.ReadAll(process)
		if err != nil {
			t.Fatal(err)
		}
		expectLines(t, string(output)+process.Wait().Notice, "採用された鍵交換："+example.negotiated+"、")
	}
}

func TestAnAlgorithmTheConfigurationRemovesIsNotOffered(t *testing.T) {
	server := newTestServer(t, serverOptions{
		Password: algorithmTestPassword, Algorithms: ssh.Algorithms{Ciphers: []string{"aes128-ctr"}},
	})
	if err := probeWithSettings(t, server, map[string]string{}); err != nil {
		t.Fatalf("the default ciphers = %v", err)
	}
	for _, written := range []string{"-aes128-ctr", "-aes*-ctr", "aes256-ctr"} {
		var mismatch *ssh.AlgorithmNegotiationError
		if err := probeWithSettings(t, server, map[string]string{"ciphers": written}); !errors.As(err, &mismatch) {
			t.Errorf("Ciphers %s = %v, want no common cipher", written, err)
		}
	}
}

func TestAnAlgorithmSshcDoesNotHaveIsNamed(t *testing.T) {
	target := targetWithSettings(t, map[string]string{
		"kexalgorithms": "sntrup761x25519-sha512,curve25519-sha256,curve25519-sha256@libssh.org",
		"ciphers":       "+aes256-cbc,aes128-cbc",
		"macs":          "hmac-sha2-256",
		// x/crypto/ssh は、セキュリティキーのホスト鍵を実装しているが、一覧には載せていない。
		"hostkeyalgorithms": "sk-ssh-ed25519@openssh.com,ssh-rsa,ssh-dss",
	})
	for keyword, missing := range map[string]string{
		"kexalgorithms": "sntrup761x25519-sha512", "ciphers": "aes256-cbc", "hostkeyalgorithms": "ssh-dss",
	} {
		detail, noticed := noticeDetail(target, keyword)
		if !noticed || !strings.HasSuffix(detail, ": "+missing) {
			t.Errorf("the notice for %s = %q, want it to name only %s", keyword, detail, missing)
		}
	}
	if detail, noticed := noticeDetail(target, "macs"); noticed {
		t.Errorf("MACs were all usable, but sshc reported %q", detail)
	}
}

// 使える方式が残らない設定で既定の方式を提示すると、ユーザーが外した方式で接続する。
func TestAConfigurationThatLeavesNoAlgorithmIsRefusedBeforeConnecting(t *testing.T) {
	for _, example := range []struct {
		settings map[string]string
		sentence string
	}{
		{map[string]string{"ciphers": "aes256-cbc"}, "Ciphersの設定「aes256-cbc」には、sshcで使用できる方式がありません。"},
		{map[string]string{"kexalgorithms": "-*"}, "KexAlgorithmsの設定「-*」には、sshcで使用できる方式がありません。"},
		{map[string]string{"hostkeyalgorithms": "ssh-dss"}, "HostKeyAlgorithmsの設定「ssh-dss」には、sshcで使用できる方式がありません。"},
		{map[string]string{"hostkeyalgorithms": "-*"}, "HostKeyAlgorithmsの設定「-*」には、sshcで使用できる方式がありません。"},
		{map[string]string{"ciphers": "aes256-ctr", "macs": "umac-64@openssh.com"}, "MACsの設定「umac-64@openssh.com」には、sshcで使用できる方式がありません。"},
	} {
		dialer := sshclient.Dialer{Dial: func(context.Context, string, string) (net.Conn, error) {
			t.Errorf("%v: sshc dialled the host", example.settings)
			return nil, errors.New("not reachable")
		}}
		target := targetWithSettings(t, example.settings)
		if got := runSentence(t, dialer, target); got != example.sentence {
			t.Errorf("%v = %q, want %q", example.settings, got, example.sentence)
		}
	}
}

// 認証付きの暗号は MAC を使わないので、OpenSSH も、使える MAC の無い設定のまま接続する。
func TestMACsThatSshcDoesNotHaveStillReachAServerThroughACipherThatNeedsNone(t *testing.T) {
	const unavailable = "umac-128-etm@openssh.com"
	settings := func() map[string]string { return map[string]string{"macs": unavailable} }

	authenticated := newTestServer(t, serverOptions{
		Password: algorithmTestPassword, Algorithms: ssh.Algorithms{Ciphers: []string{"aes256-ctr", "aes256-gcm@openssh.com"}},
	})
	if err := probeWithSettings(t, authenticated, settings()); err != nil {
		t.Errorf("a server with an authenticated cipher = %v", err)
	}

	needsMAC := newTestServer(t, serverOptions{
		Password: algorithmTestPassword, Algorithms: ssh.Algorithms{Ciphers: []string{"aes256-ctr"}},
	})
	var mismatch *ssh.AlgorithmNegotiationError
	if err := probeWithSettings(t, needsMAC, settings()); !errors.As(err, &mismatch) {
		t.Errorf("a server whose cipher needs a MAC = %v, want no common cipher", err)
	}
}

func TestSettingsSshcDoesNotFollowAreReported(t *testing.T) {
	written := map[string]string{
		"bindaddress": "192.0.2.1", "bindinterface": "eth0", "addressfamily": "inet", "compression": "yes",
		"pubkeyacceptedalgorithms": "+ssh-rsa", "batchmode": "yes", "forwardagent": "/run/agents/work.sock",
	}
	target := targetWithSettings(t, written)
	for keyword := range written {
		if _, noticed := noticeDetail(target, keyword); !noticed {
			t.Errorf("%s was dropped silently", keyword)
		}
	}
	if target.AgentForward {
		t.Error("sshc lends its own ssh-agent although the configuration names another one")
	}
}

func TestSettingsThatAskForWhatSshcDoesAnywayAreNotReported(t *testing.T) {
	target := targetWithSettings(t, map[string]string{
		"addressfamily": "any", "compression": "no", "batchmode": "no", "forwardagent": "no",
	})
	if len(target.Notices) != 0 {
		t.Errorf("notices = %#v, want none", target.Notices)
	}
}
