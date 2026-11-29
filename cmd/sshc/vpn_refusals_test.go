package main

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"

	"sshc/internal/vpn"
)

// engine の拒否は、理由の語を英語の文にして見せる。
func TestVPNRefusalsAreExplainedInASentence(t *testing.T) {
	for _, test := range []struct {
		name    string
		called  vpnInvocation
		problem string
		want    []string
	}{
		{
			name:    "改名先の名前がある",
			called:  vpnInvocation{Action: vpnRename, Name: "old", Rename: "lab"},
			problem: `{"code":"vpn_profile_exists","message":"request rejected"}`,
			want:    []string{`A VPN profile named "lab" already exists. Choose another name.`},
		},
		{
			name:    "項目の上限",
			called:  vpnInvocation{Action: vpnRename, Name: "old", Rename: "lab"},
			problem: `{"code":"vpn_profile_invalid","message":"request rejected","field":"name","reason":"too_long","limit":48}`,
			want:    []string{"name: Too long: up to 48 characters."},
		},
		{
			name:    "経路を用意できなかった",
			called:  vpnInvocation{Action: vpnUp, Name: "lab"},
			problem: `{"code":"vpn_route_failed","message":"request rejected","reason":"handshake_timeout"}`,
			want:    []string{"The handshake failed.", "sshc vpn logs lab"},
		},
		{
			name:    "Dockerが起動していない",
			called:  vpnInvocation{Action: vpnUp, Name: "lab"},
			problem: `{"code":"vpn_docker_not_running","message":"request rejected"}`,
			want:    []string{"Docker is not running."},
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, server, stateDir := newSyncCommandHarness(t, func(response http.ResponseWriter, request *http.Request) {
				response.Header().Set("Content-Type", "application/problem+json")
				response.WriteHeader(http.StatusConflict)
				_, _ = response.Write([]byte(test.problem))
			})
			defer server.Close()
			var stdout, stderr strings.Builder

			code := runVPN(context.Background(), test.called, commandEnvironment{
				stateDir: stateDir, client: server.Client(), stdout: &stdout, stderr: &stderr,
			})

			if code != 1 {
				t.Fatalf("code = %d, stderr = %q", code, stderr.String())
			}
			for _, want := range test.want {
				if !strings.Contains(stderr.String(), want) {
					t.Errorf("stderr omitted %q: %q", want, stderr.String())
				}
			}
		})
	}
}

// add で同じ名前があれば、編集するか改名するかを案内する。
func TestAnExistingProfileNameSuggestsEditingOrRenaming(t *testing.T) {
	sentence, known := describeVPNRefusal(engineProblem{Code: "vpn_profile_exists"},
		vpnInvocation{Action: vpnAdd, Name: "lab"})

	if !known || !strings.Contains(sentence, "sshc vpn edit lab") || !strings.Contains(sentence, "sshc vpn rename") {
		t.Fatalf("sentence = %q, %v", sentence, known)
	}
}

// `sshc ssh <接続先>` がルートを用意できなかったときも、`sshc vpn up` と同じ言い方で
// 理由を出し、ログの読み方を添える。
func TestAFailedRouteForAConnectionSaysWhyAndWhereTheLogsAre(t *testing.T) {
	err := describedVPNRouteError("lab", engineProblem{
		Status: 409, Code: "vpn_route_failed", Reason: string(vpn.FailureHandshakeTimeout),
	})

	message := err.Error()
	if !strings.Contains(message, "The handshake failed.") {
		t.Fatalf("message = %q", message)
	}
	if !strings.Contains(message, "sshc vpn logs lab") {
		t.Fatalf("ログの読み方が無い: %q", message)
	}
	var problem engineProblem
	if !errors.As(err, &problem) || problem.Code != "vpn_route_failed" {
		t.Fatalf("元の拒否を辿れない: %v", err)
	}
}

// 知らない失敗は、言い換えずにそのまま返す。
func TestAnUnknownRouteFailureIsLeftAsItIs(t *testing.T) {
	original := errors.New("dial unix: no such file")

	if err := describedVPNRouteError("lab", original); err != original {
		t.Fatalf("err = %v", err)
	}
}

// 入力の誤りは、engine の問題として案内せず、その誤りを文で出す。
func TestAnInputMistakeIsReportedAsItselfNotAsAnEngineProblem(t *testing.T) {
	var stderr strings.Builder

	code := finishVPNFailure(vpnInvocation{Action: vpnAdd, Name: "lab"}, errVPNInputBackend,
		commandEnvironment{stdout: &strings.Builder{}, stderr: &stderr})

	if code != 1 || stderr.String() != "sshc: "+errVPNInputBackend.sentence+"\n" {
		t.Fatalf("code = %d, stderr = %q", code, stderr.String())
	}
	if !errors.Is(errVPNInputBackend, errVPNSetupInput) {
		t.Fatal("入力の誤りとして見分けられない")
	}
}
