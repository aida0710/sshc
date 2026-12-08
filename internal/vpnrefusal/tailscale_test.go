package vpnrefusal

import (
	"strings"
	"testing"

	"sshc/internal/vpn"
)

// tailnet へ参加できなかったときは、何に失敗したかを先に書き、確かめる設定を挙げる。
func TestAFailureToJoinTheTailnetNamesWhatToCheck(t *testing.T) {
	sentence := Sentence(Refusal{Code: CodeRouteFailed, Reason: string(vpn.FailureTailscale)})

	if !strings.HasPrefix(sentence, "VPNの接続に失敗しました。tailnetへの参加に失敗しました。") {
		t.Errorf("sentence = %q", sentence)
	}
}

// tailnet の外の接続先は、接続のHostNameとサブネットのルートを指す。
func TestADestinationOutsideTheTailnetSaysWhere(t *testing.T) {
	sentence := Sentence(Refusal{Code: CodeTargetFailed, Reason: string(vpn.FailureTargetOutsideTailnet)})

	if !strings.HasPrefix(sentence, "VPN経由で接続先に接続できませんでした。接続先がtailnetにありません。") {
		t.Errorf("sentence = %q", sentence)
	}
}

// キーや接続先を直さない限り、同じ理由で繰り返す。Terminal は再接続を繰り返さない。
func TestTailscaleRefusalsStopTheReconnect(t *testing.T) {
	for _, refusal := range []Refusal{
		{Code: CodeRouteFailed, Reason: string(vpn.FailureTailscale)},
		{Code: CodeTargetFailed, Reason: string(vpn.FailureTargetOutsideTailnet)},
	} {
		if !refusal.RequiresAction() {
			t.Errorf("%s は再接続を繰り返す", refusal.Reason)
		}
	}
}
