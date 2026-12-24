package sshclient

import "strings"

// passwordChangeRequestText は、password 認証の答えにサーバーが新しいパスワードを求めたとき（RFC 4252 の
// SSH_MSG_USERAUTH_PASSWD_CHANGEREQ、番号 60）の x/crypto/ssh の文である（client_auth.go）。x/crypto/ssh はこの求めに
// 答えられず、知らない番号として断る。60 は公開鍵と keyboard-interactive のやり取りにも使う番号なので、password の答えの
// ときだけ、この意味になる。
const passwordChangeRequestText = "ssh: unexpected message type 60"

// expiredPasswordSentence は、期限切れのパスワードの変更を求められたときの文である。OpenSSH の ssh はこの求めに答えられる。
const expiredPasswordSentence = "パスワードの有効期限が切れています。sshcでは変更できません。sshで一度接続して変更してから、接続し直してください。"

// passwordChangeRequired は、パスワードの期限が切れていて、サーバーが新しいパスワードを求めた失敗である。
//
// 変えるまで同じ理由で断られるので、認証の拒否（ErrAuthenticationRejected）としても見分けられる。
type passwordChangeRequired struct{ err error }

func (required passwordChangeRequired) Error() string {
	return "the password has expired and the server asked for a new one, which sshc cannot send; " +
		"change it by connecting once with ssh, then connect again: " + required.err.Error()
}

func (required passwordChangeRequired) sentence() string { return expiredPasswordSentence }

func (required passwordChangeRequired) Unwrap() []error {
	return []error{ErrAuthenticationRejected, required.err}
}

// withPasswordChangeRequest は、最後に試した password への答えが新しいパスワードの求めだったときに、その理由の失敗にする。
func withPasswordChangeRequest(err error, failedMethods []string) error {
	answersPassword := len(failedMethods) > 0 && failedMethods[len(failedMethods)-1] == "password"
	if !answersPassword || !strings.Contains(err.Error(), passwordChangeRequestText) {
		return err
	}
	return passwordChangeRequired{err: err}
}
