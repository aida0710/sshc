package diagnostics_test

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"strings"
	"syscall"
	"testing"
	"time"

	"sshc/internal/config"
	"sshc/internal/diagnostics"
	"sshc/internal/effective"
	"sshc/internal/sshclient"
	"sshc/internal/validate"
)

// scriptedProbe は、認証テストの継ぎ目を差し替える。
//
// 本物のハンドシェイクを見るのは internal/sshclient の側である。ここが確かめるのは、
// 継ぎ目に届くまでの関門と、結果の符号への移し方である。
type scriptedProbe struct {
	calls  []string
	result sshclient.Probe
	err    error
}

func (p *scriptedProbe) dial(_ context.Context, alias string) (sshclient.Probe, error) {
	p.calls = append(p.calls, alias)
	return p.result, p.err
}

func reportFrom(t *testing.T, contents string) effective.Report {
	t.Helper()
	graph := &config.Graph{
		Root:  "/Users/tester/.ssh/config",
		Order: []string{"/Users/tester/.ssh/config"},
		Nodes: map[string]*config.Node{
			"/Users/tester/.ssh/config": {Path: "/Users/tester/.ssh/config", Editable: true, File: config.Parse([]byte(contents))},
		},
	}
	return effective.Scan(graph)
}

func TestAuthenticationTestReportsTheMethodThatWorked(t *testing.T) {
	probe := &scriptedProbe{result: sshclient.Probe{
		Method: "publickey", Tried: []string{"publickey"}, Elapsed: 12 * time.Millisecond,
	}}
	authentication := diagnostics.Authentication{Dial: probe.dial}

	result, err := authentication.Test(context.Background(), effective.Report{}, "bastion", false)
	if err != nil {
		t.Fatalf("Test = %v", err)
	}
	if !result.Authenticated || result.Outcome != diagnostics.OutcomeAuthenticated {
		t.Fatalf("result = %+v", result)
	}
	// 成功した認証方式が結果に記録される。
	if result.Method != "publickey" {
		t.Errorf("method = %q", result.Method)
	}
	if len(probe.calls) != 1 || probe.calls[0] != "bastion" {
		t.Errorf("calls = %#v", probe.calls)
	}
}

// 実行を伴うディレクティブは、確認されるまで継ぎ目に届かない。
func TestAuthenticationTestRefusesUntilUnavoidableCommandsAreAcknowledged(t *testing.T) {
	probe := &scriptedProbe{}
	authentication := diagnostics.Authentication{Dial: probe.dial}
	report := reportFrom(t, "Host jump\n\tProxyCommand /usr/bin/nc %h %p\n")

	_, err := authentication.Test(context.Background(), report, "jump", false)
	var directiveError *diagnostics.ExecutableDirectiveError
	if !errors.As(err, &directiveError) {
		t.Fatalf("Test = %v, want *ExecutableDirectiveError", err)
	}
	if len(directiveError.Directives) != 1 || directiveError.Directives[0].Keyword != "ProxyCommand" {
		t.Fatalf("directives = %#v", directiveError.Directives)
	}
	if len(probe.calls) != 0 {
		t.Fatal("a refused authentication test reached the network")
	}

	if _, err := authentication.Test(context.Background(), report, "jump", true); err != nil {
		t.Fatalf("acknowledged Test = %v", err)
	}
	if len(probe.calls) != 1 {
		t.Fatalf("acknowledged test did not run: %#v", probe.calls)
	}

	overridable := reportFrom(t, "Host jump\n\tLocalCommand /usr/bin/say hi\n")
	if _, err := authentication.Test(context.Background(), overridable, "jump", false); err != nil {
		t.Fatalf("a directive this client does not have must not block the test: %v", err)
	}
}

// エラー文ではなく型に基づいて結果を分類する。
func TestAuthenticationTestClassifiesFailuresByType(t *testing.T) {
	for _, test := range []struct {
		name string
		err  error
		want string
	}{
		{"host key changed", sshclient.ErrHostKeyChanged, diagnostics.OutcomeHostKeyChanged},
		{"host key unknown", sshclient.ErrHostKeyUnknown, diagnostics.OutcomeHostKeyUnknown},
		{"host key revoked", sshclient.ErrHostKeyRevoked, diagnostics.OutcomeHostKeyUnknown},
		{"nothing to offer", sshclient.ErrNoAuthMethod, diagnostics.OutcomeDenied},
		{"denied", fmt.Errorf("ssh: handshake failed: %w", sshclient.ErrAuthenticationRejected), diagnostics.OutcomeDenied},
		// 保存済みの値が拒否され、非対話なので代わりを尋ねられなかった。
		{"saved value denied without a prompt", fmt.Errorf("ssh: handshake failed: %w",
			errors.Join(sshclient.ErrAuthenticationRejected, sshclient.ErrPromptUnavailable)), diagnostics.OutcomeDenied},
		{"dns", &net.DNSError{Err: "no such host", Name: "nowhere.invalid"}, diagnostics.OutcomeDNSFailure},
		{"deadline", context.DeadlineExceeded, diagnostics.OutcomeTimeout},
		// net reports a refused port as an OpError wrapping the OS errno; the
		// classifier matches the errno, not the English wording.
		{"refused", &net.OpError{Op: "dial", Net: "tcp", Err: &os.SyscallError{Syscall: "connect", Err: syscall.ECONNREFUSED}}, diagnostics.OutcomeRefused},
		{"anything else", errors.New("something nobody has seen"), diagnostics.OutcomeFailed},
	} {
		probe := &scriptedProbe{err: test.err, result: sshclient.Probe{Tried: []string{"publickey"}}}
		authentication := diagnostics.Authentication{Dial: probe.dial}

		result, err := authentication.Test(context.Background(), effective.Report{}, "bastion", false)
		if err != nil {
			t.Fatalf("%s: Test = %v", test.name, err)
		}
		if result.Outcome != test.want {
			t.Errorf("%s: outcome = %q, want %q", test.name, result.Outcome, test.want)
		}
		if result.Authenticated {
			t.Errorf("%s: a failure reported authentication", test.name)
		}
		// 失敗の説明には、試した方式が入る。何も試していないのか、試して
		// 断られたのかは別の結果である。
		if !strings.Contains(result.Detail, "publickey") {
			t.Errorf("%s: detail = %q", test.name, result.Detail)
		}
	}
}

// 停止した認証テストには結果が無い。接続先に断られたかのような結果（failed）を作らない。
func TestAStoppedAuthenticationTestReturnsTheCancellationInsteadOfAResult(t *testing.T) {
	ctx, stop := context.WithCancel(context.Background())
	authentication := diagnostics.Authentication{Dial: func(ctx context.Context, _ string) (sshclient.Probe, error) {
		stop()
		<-ctx.Done()
		return sshclient.Probe{Tried: []string{"publickey"}}, fmt.Errorf("the vpn route stopped: %w", ctx.Err())
	}}

	result, err := authentication.Test(ctx, effective.Report{}, "bastion", false)

	if !errors.Is(err, context.Canceled) {
		t.Fatalf("Test = %+v, %v, want the cancellation", result, err)
	}
}

func TestAuthenticationTestRejectsUnsafeAliasesAndCapsReportedOutput(t *testing.T) {
	probe := &scriptedProbe{}
	authentication := diagnostics.Authentication{Dial: probe.dial}

	if _, err := authentication.Test(
		context.Background(), effective.Report{}, "-oProxyCommand=id", false,
	); !errors.Is(err, validate.ErrUnsafeAlias) {
		t.Fatalf("unsafe alias = %v, want ErrUnsafeAlias", err)
	}
	if len(probe.calls) != 0 {
		t.Fatal("an unsafe alias reached the network")
	}

	long := strings.Repeat("b", diagnostics.MaxReportedOutput*2)
	probe.result = sshclient.Probe{Method: "publickey", Banner: long}
	result, err := authentication.Test(context.Background(), effective.Report{}, "bastion", false)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Detail) > diagnostics.MaxReportedOutput || !result.Truncated {
		t.Fatalf("detail = %d bytes, truncated = %v", len(result.Detail), result.Truncated)
	}
}

// 手段が無いなら、試したふりをしない。
func TestAuthenticationTestWithoutAProbeRefuses(t *testing.T) {
	if _, err := (diagnostics.Authentication{}).Test(
		context.Background(), effective.Report{}, "bastion", false,
	); !errors.Is(err, diagnostics.ErrNoAuthenticator) {
		t.Fatalf("Test = %v, want ErrNoAuthenticator", err)
	}
}
