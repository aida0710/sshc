package application

import (
	"errors"
	"testing"

	"sshc/internal/secret"
)

const edgeConfig = "Host edge\n\tHostName 10.9.9.1\n\tUser deploy\n"

// edgeThroughLab は、VPN プロファイル lab を通り、パスワードを保存した接続先 edge を持つ harness を作る。
// プロファイル office も登録してある。
func edgeThroughLab(t *testing.T) connectionUpdateHarness {
	t.Helper()
	harness := newConnectionUpdateHarness(t, edgeConfig)
	for _, profile := range []VPNProfile{labProfile(), officeProfile()} {
		change, err := harness.service.PlanVPNProfileCreate(profile)
		commitVPNProfileChange(t, harness.service, change, err)
	}
	setConnectionVPN(t, harness.service, "edge", "lab")
	setPasswordForCurrentTarget(t, harness, "edge", "edge-password")
	return harness
}

func vpnOf(t *testing.T, service *Service, alias string) string {
	t.Helper()
	name, err := service.ConnectionVPN(alias)
	if err != nil {
		t.Fatal(err)
	}
	return name
}

func updateEdge(vpn string, password UpdateConnectionPasswordKind) UpdateConnectionRequest {
	return UpdateConnectionRequest{
		Identity: HostIdentity{Path: "config", Alias: "edge"}, Base: edgeConfig,
		VPN: &vpn, Password: UpdateConnectionPassword{Kind: password},
	}
}

func TestUpdateConnectionでVPNを変えると同じ保存でパスワードも新しいルートで使える(t *testing.T) {
	harness := edgeThroughLab(t)

	if _, err := harness.service.UpdateConnection(harness.inventory, updateEdge("office", UpdatePasswordRebind)); err != nil {
		t.Fatal(err)
	}

	if got := vpnOf(t, harness.service, "edge"); got != "office" {
		t.Errorf("VPN = %q, want office", got)
	}
	binding := passwordBindingOf(t, harness.service, "edge")
	if got := harness.secrets.BoundFor(secret.KindPassword, "edge", binding); got != "edge-password" {
		t.Errorf("through office, the password = %q, want it released", got)
	}
}

func TestUpdateConnectionでVPNだけを外せる(t *testing.T) {
	harness := edgeThroughLab(t)

	if _, err := harness.service.UpdateConnection(harness.inventory, updateEdge("", UpdatePasswordUnchanged)); err != nil {
		t.Fatal(err)
	}

	if got := vpnOf(t, harness.service, "edge"); got != "" {
		t.Errorf("VPN = %q, want none", got)
	}
	if hosts := loadMetadata(t, harness.service).Hosts; len(hosts) != 0 {
		t.Errorf("metadata hosts = %#v, want no entry that says nothing", hosts)
	}
}

func TestUpdateConnectionは無いVPNプロファイルと変わらない指定を断る(t *testing.T) {
	harness := edgeThroughLab(t)

	if _, err := harness.service.UpdateConnection(harness.inventory, updateEdge("absent", UpdatePasswordUnchanged)); !errors.Is(err, ErrUnknownVPNProfile) {
		t.Errorf("an unknown profile = %v, want ErrUnknownVPNProfile", err)
	}
	if _, err := harness.service.UpdateConnection(harness.inventory, updateEdge("lab", UpdatePasswordUnchanged)); !errors.Is(err, ErrNoConnectionUpdate) {
		t.Errorf("the same profile = %v, want ErrNoConnectionUpdate", err)
	}
	if got := vpnOf(t, harness.service, "edge"); got != "lab" {
		t.Errorf("VPN after the refusals = %q, want lab", got)
	}
}
