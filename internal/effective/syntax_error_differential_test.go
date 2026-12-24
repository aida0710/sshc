package effective_test

import (
	"errors"
	"os/exec"
	"slices"
	"testing"

	"sshc/internal/config"
)

// TestSyntaxErrorsMatchInstalledOpenSSH は、行の書き方の誤りの診断が、本物の ssh が設定を読まずに止まる行だけに付くことを
// 確かめる。誤りは、接続先に一致しない Host の中に置く。そこにあっても ssh は止まる。
//
// 同じ場合分けを、ssh の無い環境でも internal/config の TestResolveReportsTheSyntaxOpenSSHStopsAt が固定する。
func TestSyntaxErrorsMatchInstalledOpenSSH(t *testing.T) {
	sshPath, err := exec.LookPath("ssh")
	if err != nil {
		t.Skip("OpenSSH ssh is not installed; skipping the differential test")
	}
	syntaxErrors := []string{config.DiagnosticUnclosedQuote, config.DiagnosticDirectiveWithoutArgument, config.DiagnosticIncludeEmpty}

	for _, line := range []string{
		`User "ops`, `RemoteCommand echo it's up`, `Host "dunlin`, `ProxyCommand sh -c "nc`, `User o"p"s`, `User "ops" # it's`,
		`User"ops`, `User="ops`, `User it\'s`, `IdentityFile "C:\keys\"`,
		`HostName`, `Port = `, `Host`, `Foo`, `Protocol`, `Include`, `Include ""`, `Include # later`,
	} {
		t.Run(line, func(t *testing.T) {
			home := t.TempDir()
			configPath := writeSSHConfigFixture(t, home, "IgnoreUnknown Foo\nHost pelican\n  "+line+"\n", nil)

			found := slices.ContainsFunc(resolveFixture(t, home, configPath).Diagnostics, func(diagnostic config.Diagnostic) bool {
				return slices.Contains(syntaxErrors, diagnostic.Code)
			})
			_, err := sshG(sshPath, home, configPath, "mirage")
			var exit *exec.ExitError
			if err != nil && !errors.As(err, &exit) {
				t.Fatalf("ssh -G = %v", err)
			}
			if stopped := err != nil; found != stopped {
				t.Errorf("a syntax error is reported = %v, ssh -G stops = %v", found, stopped)
			}
		})
	}
}
