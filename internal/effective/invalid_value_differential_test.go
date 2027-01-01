package effective_test

import (
	"os/exec"
	"slices"
	"testing"

	"sshc/internal/config"
)

// TestInvalidValuesStopInstalledOpenSSH は、値を読めないと知らせた行で、本物の ssh も止まることを確かめる。逆は求めない。
// 止まるかがバージョンで分かれる値は、知らせないことにしている。
//
// どの値を知らせるかは、internal/config の TestResolveReportsTheValuesOpenSSHStopsAt が固定する。ここでは、CI の
// OpenSSH（Ubuntu、macOS、Windows）のどれでも、知らせた値が読めないことを見る。
func TestInvalidValuesStopInstalledOpenSSH(t *testing.T) {
	sshPath, err := exec.LookPath("ssh")
	if err != nil {
		t.Skip("OpenSSH ssh is not installed; skipping the differential test")
	}
	for _, line := range []string{
		`Port abc`, `Port 0`, `Port 65536`, `Port 22x`, `Port # later`,
		`CanonicalizeMaxDots many`, `ConnectionAttempts -1`, `NumberOfPasswordPrompts none`, `ServerAliveCountMax 3s`, `ServerAliveCountMax ""`,
		`ConnectTimeout soon`, `ForwardX11Timeout 5x`, `ServerAliveInterval no`, `ConnectTimeout None`,
		`BatchMode on`, `CanonicalizeFallbackLocal on`, `ChallengeResponseAuthentication on`, `CheckHostIP on`, `ClearAllForwardings on`,
		`Compression on`, `EnableSSHKeysign on`, `ExitOnForwardFailure on`, `ForwardX11 on`, `ForwardX11Trusted on`, `GatewayPorts on`,
		`HashKnownHosts on`, `HostbasedAuthentication on`, `IdentitiesOnly on`, `KbdInteractiveAuthentication on`, `KeepAlive on`,
		`NoHostAuthenticationForLocalhost on`, `PasswordAuthentication on`, `PermitLocalCommand on`, `ProxyUseFdpass on`,
		`StreamLocalBindUnlink on`, `TCPKeepAlive on`, `VisualHostKey on`,
	} {
		t.Run(line, func(t *testing.T) {
			home := t.TempDir()
			// 一致しない Host の中に置く。そこにあっても ssh は止まる。
			configPath := writeSSHConfigFixture(t, home, "Host pelican\n  "+line+"\n", nil)

			reported := slices.ContainsFunc(resolveFixture(t, home, configPath).Diagnostics, func(diagnostic config.Diagnostic) bool {
				return diagnostic.Code == config.DiagnosticInvalidValue || diagnostic.Code == config.DiagnosticDirectiveWithoutArgument
			})
			if !reported {
				t.Fatal("the value is not reported")
			}
			if _, err := sshG(sshPath, home, configPath, "mirage"); err == nil {
				t.Error("ssh -G reads the value sshc reports as unreadable")
			}
		})
	}
}

// 読める値を誤りと知らせると、直さなくてよい行を直させることになる。
func TestValuesInstalledOpenSSHReadsAreNotReported(t *testing.T) {
	sshPath, err := exec.LookPath("ssh")
	if err != nil {
		t.Skip("OpenSSH ssh is not installed; skipping the differential test")
	}
	for _, line := range []string{
		`Port 22`, `Port=2222`, `Port "0022" # later`, `Port ssh`, `Port https`, `ServerAliveCountMax +3`, `ConnectTimeout none`,
		`ConnectTimeout +5`, `ServerAliveInterval 1h30m`, `BatchMode YES`, `ForwardX11 true`, `Compression no`,
	} {
		t.Run(line, func(t *testing.T) {
			home := t.TempDir()
			configPath := writeSSHConfigFixture(t, home, "Host pelican\n  "+line+"\n", nil)
			if _, err := sshG(sshPath, home, configPath, "mirage"); err != nil {
				t.Skipf("this ssh does not read the value: %v", err)
			}
			if diagnostics := resolveFixture(t, home, configPath).Diagnostics; len(diagnostics) != 0 {
				t.Errorf("diagnostics = %#v, want none for a value ssh reads", diagnostics)
			}
		})
	}
}
