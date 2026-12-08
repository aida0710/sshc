package main

import (
	"strings"

	"sshc/internal/application"
	"sshc/internal/vpn"
)

// Tailscale のプロファイルの入力（sshc vpn add と sshc vpn edit）。

// はい・いいえで答える質問の、答えの語である。
const (
	answerYes = "yes"
	answerNo  = "no"
)

var errVPNInputYesNo = &vpnInputError{sentence: "Answer yes or no.", cause: errVPNSetupInput}

// readTailscaleProfile は、Tailscale の設定と、tailnet へ参加するキーを読む。
func readTailscaleProfile(
	p vpnProfilePrompter, current *application.TailscaleProfile, keeps bool,
) (*application.TailscaleProfile, []vpnSecretField, error) {
	var previous application.TailscaleProfile
	if current != nil {
		previous = *current
	}
	// タグは、OAuthクライアントのシークレットで参加するときに要る。キーとの組み合わせは
	// engine が確かめる。
	tags, err := p.optional("Tags (comma separated, like tag:sshc)", strings.Join(previous.Tags, ","))
	if err != nil {
		return nil, nil, err
	}
	acceptRoutes, err := readYesNo(p, "Use subnet routes", previous.AcceptRoutes)
	if err != nil {
		return nil, nil, err
	}
	loginServer, err := p.optional("Control server URL of a self-hosted tailnet", previous.LoginServer)
	if err != nil {
		return nil, nil, err
	}
	field := vpnSecretField{name: vpn.SecretKeyTailscaleAuthKey}
	if field.value, err = p.secret("Auth key or OAuth client secret", keeps); err != nil {
		return nil, nil, err
	}
	secrets := sentSecrets(field)
	if err := requireSecret(field.value, keeps); err != nil {
		return nil, secrets, err
	}
	return &application.TailscaleProfile{
		Tags: splitCommaSeparated(tags), AcceptRoutes: acceptRoutes, LoginServer: loginServer,
	}, secrets, nil
}

// readYesNo は、はい・いいえで答える質問を読む。空欄は current のままにする。
func readYesNo(p vpnProfilePrompter, label string, current bool) (bool, error) {
	initial := answerNo
	if current {
		initial = answerYes
	}
	answer, err := p.required(label+" ("+answerYes+"/"+answerNo+")", initial)
	if err != nil {
		return false, err
	}
	switch answer {
	case answerYes:
		return true, nil
	case answerNo:
		return false, nil
	}
	return false, errVPNInputYesNo
}
