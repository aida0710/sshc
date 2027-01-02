package acceptance_test

import (
	"strings"
	"testing"
)

// signInReason は、画面のログインの操作をこのマシンに残す理由である。
const signInReason = "画面のログインは、どのリモートセッションを選んでいても、このマシンのエンジンへのものである"

// fontReason は、ダウンロードして使うフォントの操作をこのマシンに残す理由である。
const fontReason = "字を描くのは手元のブラウザで、画面の見た目の設定もこのマシンのものを読むので、フォントもこのマシンに置く"

// thisMachineOnlyOperations は、リモートセッションを選んでいても実行先へ取り次がず、このマシンのエンジンが
// 答える /api/v1 の操作と、その理由である。ここに無い操作は、httpserver の forwardedRoutes（ターミナルは
// registerRemoteEngineRoutes）で /api/v1/engines/:runTarget の下にも登録する。
var thisMachineOnlyOperations = map[string]string{
	"POST /api/v1/session/bootstrap":            signInReason,
	"POST /api/v1/session/recover":              signInReason,
	"POST /api/v1/session/renew":                signInReason,
	"POST /api/v1/session/confirm-registration": signInReason,
	"POST /api/v1/session/sign-out":             signInReason,
	"POST /api/v1/session/sign-out-others":      "画面のログインを消す相手は、このマシンのエンジンにログインしているほかのブラウザである",
	"GET /api/v1/health":                        "ログインの前に、画面がこのマシンのエンジンの動いていることとバージョンを確かめる",
	"GET /api/v1/run-target-compatibility": "実行先は互換の番号が同じときだけ使えるので、" +
		"つながっている実行先の番号もこのマシンと同じである（docs/design.md）",
	"GET /api/v1/fonts":                         fontReason,
	"POST /api/v1/fonts/:name/download":         fontReason,
	"DELETE /api/v1/fonts/:name":                fontReason,
	"GET /api/v1/fonts/files/:digest":           fontReason,
	"GET /api/v1/terminal/sessions/:id/control": "CLI の自動操作（sshc terminal read）が読む制御用の読み取りで、画面は使わない",
	"GET /api/v1/terminal/waiting-programs":     "Android のアプリの sshc エンジンが、リモートセッションの待ちを通知するために実行先へ直接尋ねる。画面は使わない",
}

// リモートセッションを選んでいる間、画面はまるごと実行先のものになる。取り次ぎに足し忘れた操作は、実行先を
// 選んでいるときだけ 404 になり、画面からその操作が消える。新しい操作は、取り次ぐか、このマシンだけのものとして
// 理由を書くかのどちらかにする。
func TestEveryOperationIsForwardedToTheRunTargetOrKeptOnThisMachineForAStatedReason(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	registered := map[string]bool{}
	for _, route := range f.apiRoutes() {
		registered[route.Method+" "+route.Path] = true
	}

	classified := 0
	for operation := range registered {
		method, path, _ := strings.Cut(operation, " ")
		rest, found := strings.CutPrefix(path, "/api/v1/")
		if !found || rest == "engines" || strings.HasPrefix(rest, "engines/") {
			continue
		}
		classified++
		forwarded := registered[method+" /api/v1/engines/:runTarget/"+rest]
		_, kept := thisMachineOnlyOperations[operation]
		switch {
		case forwarded && kept:
			t.Errorf("%s is forwarded to the run target but listed as this machine's only", operation)
		case !forwarded && !kept:
			t.Errorf("%s is neither forwarded to the run target (forwardedRoutes in internal/httpserver/remote_engine_forwards.go) "+
				"nor listed as this machine's only with a reason (thisMachineOnlyOperations)", operation)
		}
	}
	if classified == 0 {
		t.Fatal("no operation outside /api/v1/engines was registered; the test classifies nothing")
	}
	for operation := range thisMachineOnlyOperations {
		if !registered[operation] {
			t.Errorf("%s is listed as this machine's only but the server registers no such operation", operation)
		}
	}
}
