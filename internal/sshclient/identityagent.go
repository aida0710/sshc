package sshclient

import (
	"strings"

	"sshc/internal/effective"
)

// IdentityAgent は、この接続で使う ssh-agent の指定（IdentityAgent）である。零値は、書かれていない
// ことを表し、既定の agent（Auth.Agent）を使う。
type IdentityAgent struct {
	// Disabled は、agent を使わない指定である。IdentityAgent none と、名指した環境変数が無いときに立つ。
	Disabled bool
	// Address は、既定の agent の代わりに使う agent の宛先（unix ソケットのパス、Windows では
	// named pipe の名前）である。空なら既定の agent を使う。
	Address string
}

// defaultAgentVariable は、既定の agent の宛先を持つ環境変数の名前である。IdentityAgent にこの名前を
// 書くと、OpenSSH は既定の agent を使う。
const defaultAgentVariable = "SSH_AUTH_SOCK"

// identityAgentFrom は、設定の IdentityAgent を OpenSSH と同じく読む。
//
// none は agent を使わない。SSH_AUTH_SOCK は既定の agent を使う。$NAME（波かっこの無い古い書き方）は
// その環境変数の値を宛先にし、変数が無ければ agent を使わない。それ以外はファイルのパスとして ~、
// ${NAME}、トークンを展開する。展開できない値では agent を使わず、理由を知らせる。名指していない
// 既定の agent へ黙って替えると、その接続で見せないつもりの鍵を相手に見せ、転送で貸すことになる。
func identityAgentFrom(values effective.Values, facts effective.LocalFacts, tokens effective.TokenTarget) (IdentityAgent, []Notice) {
	written := values.First("identityagent")
	switch {
	case written == "", written == defaultAgentVariable, written == "$"+defaultAgentVariable:
		return IdentityAgent{}, nil
	case strings.EqualFold(written, "none"):
		return IdentityAgent{Disabled: true}, nil
	}
	if name, legacy := strings.CutPrefix(written, "$"); legacy && !strings.HasPrefix(name, "{") {
		address, set := lookupEnvironment(facts, name)
		if !set || address == "" {
			return IdentityAgent{Disabled: true}, nil
		}
		return IdentityAgent{Address: address}, nil
	}
	address, err := effective.ExpandFilePath(written, facts, tokens)
	if err != nil {
		return IdentityAgent{Disabled: true}, []Notice{{
			Keyword: "identityagent",
			Detail:  "sshc uses no ssh-agent for this connection, because it cannot open " + written + ": " + identityPathProblem(err),
		}}
	}
	return IdentityAgent{Address: address}, nil
}

func lookupEnvironment(facts effective.LocalFacts, name string) (string, bool) {
	if facts.LookupEnv == nil {
		return "", false
	}
	return facts.LookupEnv(name)
}
