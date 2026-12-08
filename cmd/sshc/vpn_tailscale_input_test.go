package main

import (
	"errors"
	"slices"
	"testing"

	"sshc/internal/application"
	"sshc/internal/vpn"
)

func savedTailscaleProfile() application.VPNProfile {
	return application.VPNProfile{
		Name: "tailnet", Backend: vpn.Tailscale, DNS: []string{vpn.TailscaleResolver},
		Tailscale: &application.TailscaleProfile{Tags: []string{"tag:sshc"}, AcceptRoutes: true},
	}
}

// 作成では、DNS サーバーを空欄のままにすると、tailnet の名前に答えるアドレスになる。
func TestAddingATailscaleProfileStartsFromTheTailnetResolver(t *testing.T) {
	p := profilePrompter(t, "tailscale\n\ntag:sshc, tag:ops\n\n\n", "tskey-client-fixture")

	input, err := readVPNProfile(p, "tailnet", nil)

	if err != nil {
		t.Fatalf("readVPNProfile = %v", err)
	}
	if !slices.Equal(input.profile.DNS, []string{vpn.TailscaleResolver}) {
		t.Fatalf("DNS = %v", input.profile.DNS)
	}
	settings := input.profile.Tailscale
	if settings == nil || !slices.Equal(settings.Tags, []string{"tag:sshc", "tag:ops"}) ||
		settings.AcceptRoutes || settings.LoginServer != "" {
		t.Fatalf("profile = %+v", settings)
	}
	if len(input.secrets) != 1 || input.secrets[0].name != vpn.SecretKeyTailscaleAuthKey {
		t.Fatalf("secrets = %+v", input.secrets)
	}
}

// 接続先をアドレスでしか書かないなら、DNS サーバーを - で消せる。
func TestAddingATailscaleProfileCanGoWithoutAResolver(t *testing.T) {
	p := profilePrompter(t, "tailscale\n-\n\nyes\nhttps://headscale.example.jp\n", "hskey-auth-fixture")

	input, err := readVPNProfile(p, "tailnet", nil)

	if err != nil {
		t.Fatalf("readVPNProfile = %v", err)
	}
	if input.profile.DNS != nil {
		t.Fatalf("DNS = %v", input.profile.DNS)
	}
	settings := input.profile.Tailscale
	if settings == nil || len(settings.Tags) != 0 || !settings.AcceptRoutes ||
		settings.LoginServer != "https://headscale.example.jp" {
		t.Fatalf("profile = %+v", settings)
	}
}

// 編集では、何も入力しなければ保存済みの値のまま、キーも送らない。
func TestEditingATailscaleProfileWithBlankAnswersKeepsEverything(t *testing.T) {
	p := profilePrompter(t, "\n\n\n\n\n", "")
	p.editing = true
	saved := savedTailscaleProfile()

	input, err := readVPNProfile(p, "tailnet", &saved)

	if err != nil {
		t.Fatalf("readVPNProfile = %v", err)
	}
	settings := input.profile.Tailscale
	if !slices.Equal(input.profile.DNS, saved.DNS) || settings == nil ||
		!slices.Equal(settings.Tags, saved.Tailscale.Tags) || !settings.AcceptRoutes {
		t.Fatalf("profile = %+v %+v", input.profile, settings)
	}
	if len(input.secrets) != 0 {
		t.Fatalf("空欄のキーを送ろうとした: %+v", input.secrets)
	}
}

func TestAddingATailscaleProfileWithoutAKeyIsRefused(t *testing.T) {
	p := profilePrompter(t, "tailscale\n\n\n\n\n", "")

	_, err := readVPNProfile(p, "tailnet", nil)

	if !errors.Is(err, errVPNInputMissing) {
		t.Fatalf("readVPNProfile = %v, want %v", err, errVPNInputMissing)
	}
}

// サブネットのルートを使うかは、yes か no で答える。
func TestAnAnswerOtherThanYesOrNoIsRefused(t *testing.T) {
	p := profilePrompter(t, "tailscale\n\n\nmaybe\n", "")

	_, err := readVPNProfile(p, "tailnet", nil)

	if !errors.Is(err, errVPNInputYesNo) {
		t.Fatalf("readVPNProfile = %v, want %v", err, errVPNInputYesNo)
	}
}
