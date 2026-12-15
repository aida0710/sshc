package application

import (
	"errors"
	"testing"
)

const jumpConfig = "Host bastion\n\tHostName jump.example\n\nHost edge\n\tHostName edge.example\n"

func updateEdgeJump(base string, change ConnectionStringChange) UpdateConnectionRequest {
	return UpdateConnectionRequest{
		Identity: HostIdentity{Path: "config", Alias: "edge"}, Base: base, ProxyJump: &change,
	}
}

func TestUpdateConnectionで踏み台を付けて外せる(t *testing.T) {
	harness := newConnectionUpdateHarness(t, jumpConfig)

	if _, err := harness.service.UpdateConnection(harness.inventory, updateEdgeJump(jumpConfig, ConnectionStringChange{
		Action: ConnectionChangeSet, Value: "bastion",
	})); err != nil {
		t.Fatal(err)
	}
	through := readFile(t, harness.workspace, "config")
	if want := jumpConfig + "\tProxyJump bastion\n"; through != want {
		t.Fatalf("config = %q, want %q", through, want)
	}

	if _, err := harness.service.UpdateConnection(harness.inventory, updateEdgeJump(through, ConnectionStringChange{
		Action: ConnectionChangeInherit,
	})); err != nil {
		t.Fatal(err)
	}
	if got := readFile(t, harness.workspace, "config"); got != jumpConfig {
		t.Errorf("after going back, config = %q, want %q", got, jumpConfig)
	}
}

// 保存した接続先に無い行き先と、いくつもの踏み台は、画面の［その他（直接入力）］から書ける。
func TestUpdateConnectionは保存していない踏み台とその並びを書ける(t *testing.T) {
	for _, value := range []string{"none", "ops@gateway.example:2222", "bastion,ops@gateway.example"} {
		harness := newConnectionUpdateHarness(t, jumpConfig)
		if _, err := harness.service.UpdateConnection(harness.inventory, updateEdgeJump(jumpConfig, ConnectionStringChange{
			Action: ConnectionChangeSet, Value: value,
		})); err != nil {
			t.Errorf("%s = %v", value, err)
			continue
		}
		if got, want := readFile(t, harness.workspace, "config"), jumpConfig+"\tProxyJump "+value+"\n"; got != want {
			t.Errorf("config = %q, want %q", got, want)
		}
	}
}

func TestUpdateConnectionは踏み台にできない値を断る(t *testing.T) {
	for _, value := range []string{"", "edge", "ops@Edge:22", "bastion,", "two words"} {
		harness := newConnectionUpdateHarness(t, jumpConfig)
		_, err := harness.service.UpdateConnection(harness.inventory, updateEdgeJump(jumpConfig, ConnectionStringChange{
			Action: ConnectionChangeSet, Value: value,
		}))
		if !errors.Is(err, ErrInvalidProxyJump) {
			t.Errorf("%q = %v, want ErrInvalidProxyJump", value, err)
		}
		if got := readFile(t, harness.workspace, "config"); got != jumpConfig {
			t.Errorf("the refused value %q wrote %q", value, got)
		}
	}
}
