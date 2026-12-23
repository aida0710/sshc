package sshclient

import (
	"regexp"
	"strings"
)

// 新しいパスワードと今のパスワードの問いは、見分ける語のすぐあと（あいだは「UNIX」などの2語まで）に「password」が
// 続くものに限る。問いには接続先の名前も入るので（ops@new-web's password:）、離れた語まで見ると取り違える。

// newPasswordQuestion は、変更後のパスワードを決める問いか、その打ち直しを求める問いである。
var newPasswordQuestion = regexp.MustCompile(
	`(?i)\b(new|re-?type|re-?enter|confirm)\s+(\w+\s+){0,2}passw(or)?d|新しい.*パスワード|パスワード.*(再入力|確認)`)

// currentPasswordQuestion は、パスワードを変える前に、今のパスワードをもう一度求める問いである。
var currentPasswordQuestion = regexp.MustCompile(
	`(?i)\b(current|old)\)?\s+(\w+\s+){0,2}passw(or)?d|(現在|古い).*パスワード`)

// accountPasswordQuestion は、パスワードと名乗る問いである。
var accountPasswordQuestion = regexp.MustCompile(`(?i)passw(or)?d|パスワード`)

// asksForNewPassword は、期限切れのパスワードを変えさせるサーバーが、新しいパスワードを尋ねているかを返す。
func asksForNewPassword(question string) bool {
	return newPasswordQuestion.MatchString(askingLine(question))
}

// asksForLoginPassword は、ログインのパスワードを尋ねているかを返す。答えたあとでまた尋ねられたら、断られている。
//
// 今のパスワードと新しいパスワードの問いは当てはまらない。どちらも、ログインのパスワードが通ったあとに来る。
func asksForLoginPassword(question string) bool {
	line := askingLine(question)
	return accountPasswordQuestion.MatchString(line) &&
		!newPasswordQuestion.MatchString(line) && !currentPasswordQuestion.MatchString(line)
}

// askingLine は、サーバーの問いのうち、尋ねている行を返す。sshd は、PAM の知らせ（パスワードの期限が切れた、など）を
// 次の問いの前の行に入れて送る。
func askingLine(question string) string {
	lines := strings.Split(strings.TrimSpace(question), "\n")
	return strings.TrimSpace(lines[len(lines)-1])
}
