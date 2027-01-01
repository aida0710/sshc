package sshclient

import (
	"slices"
	"strings"

	"golang.org/x/crypto/ssh"

	"sshc/internal/connectionlog"
	"sshc/internal/terminal"
)

func describeAlgorithmOffers(trace *tracer, config *ssh.ClientConfig) {
	if !trace.enabled(connectionlog.Full) {
		return
	}
	// Read the library's actual defaults without changing the connection policy.
	defaults := config.Config
	defaults.SetDefaults()
	trace.say(connectionlog.Full, "提示する鍵交換アルゴリズム：%s", strings.Join(defaults.KeyExchanges, ", "))
	trace.say(connectionlog.Full, "提示する暗号：%s", strings.Join(defaults.Ciphers, ", "))
	trace.say(connectionlog.Full, "提示するMAC：%s", strings.Join(defaults.MACs, ", "))
}

// describeServer は、サーバーのバージョンと、鍵交換で決まったアルゴリズムを書く。
func describeServer(trace *tracer, server ssh.ConnMetadata, algorithms ssh.NegotiatedAlgorithms) {
	trace.say(connectionlog.Detailed, "サーバーのSSHバージョン：%s", terminal.DisplayText(string(server.ServerVersion()), maxBannerLineRunes))
	trace.say(connectionlog.Detailed, "採用された鍵交換：%s、ホスト鍵：%s", algorithms.KeyExchange, algorithms.HostKey)
	trace.say(connectionlog.Detailed, "クライアント → サーバー：暗号%s、MAC %s", algorithms.Write.Cipher, negotiatedMAC(algorithms.Write))
	trace.say(connectionlog.Detailed, "サーバー → クライアント：暗号%s、MAC %s", algorithms.Read.Cipher, negotiatedMAC(algorithms.Read))
}

func negotiatedMAC(algorithms ssh.DirectionAlgorithms) string {
	if algorithms.MAC == "" {
		return "暗号に内蔵（AEAD）"
	}
	return algorithms.MAC
}

// authenticationProgress は、認証の経過を接続ログに書く。
type authenticationProgress struct {
	trace *tracer
	// started は、最初の1回だけ書く行（サーバーのバージョンと、決まったアルゴリズム）を書いたことである。
	started bool
}

// describe は、方式を1つ試すたびに、サーバーの答えを書く。
func (p *authenticationProgress) describe(attempted *ssh.ClientAuthContext) {
	trace := p.trace
	if !trace.enabled(connectionlog.Detailed) {
		return
	}
	if !p.started {
		describeServer(trace, attempted.Metadata, attempted.Algorithms)
		p.started = true
	}
	trace.say(connectionlog.Detailed, "サーバーが受け付ける認証方式：%s", strings.Join(attempted.AllowedMethods, ", "))
	if len(attempted.TriedMethods) > 0 {
		// 残りの鍵を続けて試すと、publickey が続けて並ぶ。
		trace.say(connectionlog.Detailed, "成功しなかった認証方式：%s", strings.Join(slices.Compact(attempted.TriedMethods), ", "))
	}
	if len(attempted.PartialSuccessMethods) > 0 {
		trace.say(connectionlog.Detailed, "追加認証待ち（成功済み：%s）", strings.Join(attempted.PartialSuccessMethods, ", "))
	}
}
