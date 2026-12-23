package main

import (
	"context"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
)

// unreachableEngineCommand は、engine に届かないときの案内を確かめるコマンドの呼び方。
type unreachableEngineCommand func(ctx context.Context, stateDir string, client *http.Client, stderr io.Writer) int

// sshc status、sshc vault は、sshc ssh と同じく、engine に届かない理由
// ごとにユーザーが次にすることを案内する。
var unreachableEngineCommands = map[string]unreachableEngineCommand{
	"status": func(ctx context.Context, stateDir string, client *http.Client, stderr io.Writer) int {
		return runStatus(ctx, commandEnvironment{stateDir: stateDir, client: client, stdout: io.Discard, stderr: stderr}, false)
	},
	"vault status": func(ctx context.Context, stateDir string, client *http.Client, stderr io.Writer) int {
		return runVault(ctx, "status", commandEnvironment{
			stateDir: stateDir, client: client, stdout: io.Discard, stderr: stderr,
		})
	},
}

// engineAPICommands は、engine の API のセッションを借りてから動くコマンド。engine に届かない理由を、sshc status と
// 同じ文で案内する。
var engineAPICommands = map[string]unreachableEngineCommand{
	"otp list": func(ctx context.Context, stateDir string, client *http.Client, stderr io.Writer) int {
		return runOTP(ctx, otpInvocation{Action: otpList}, commandEnvironment{stateDir: stateDir, client: client, stdout: io.Discard, stderr: stderr})
	},
	"sync": func(ctx context.Context, stateDir string, client *http.Client, stderr io.Writer) int {
		return runSync(ctx, syncInvocation{Action: syncStatus}, commandEnvironment{stateDir: stateDir, client: client, stdout: io.Discard, stderr: stderr})
	},
	"terminal list": func(ctx context.Context, stateDir string, client *http.Client, stderr io.Writer) int {
		return runTerminal(ctx, terminalInvocation{Action: terminalList}, commandEnvironment{stateDir: stateDir, client: client, stdout: io.Discard, stderr: stderr})
	},
	"sftp settings": func(ctx context.Context, stateDir string, client *http.Client, stderr io.Writer) int {
		return runSFTP(ctx, sftpInvocation{Action: sftpSettings}, commandEnvironment{stateDir: stateDir, client: client, stdout: io.Discard, stderr: stderr})
	},
	"vpn": func(ctx context.Context, stateDir string, client *http.Client, stderr io.Writer) int {
		return runVPN(ctx, vpnInvocation{Action: vpnList}, commandEnvironment{stateDir: stateDir, client: client, stdout: io.Discard, stderr: stderr})
	},
}

// forEachUnreachableCommand は、engine に届かないときに同じ案内を出すコマンドのそれぞれで check を走らせる。
func forEachUnreachableCommand(t *testing.T, check func(*testing.T, unreachableEngineCommand)) {
	t.Helper()
	for _, commands := range []map[string]unreachableEngineCommand{unreachableEngineCommands, engineAPICommands} {
		for name, run := range commands {
			t.Run(name, func(t *testing.T) { check(t, run) })
		}
	}
}

// handoffToListener は、handoff が address を指す状態を作る。
func handoffToListener(t *testing.T, address net.Addr) string {
	t.Helper()
	stateDir := t.TempDir()
	writeTestHandoff(t, stateDir, "http://"+address.String())
	return stateDir
}

// silentListener は、接続を受け付けるが応答しない process の代わり。
func silentListener(t *testing.T) net.Listener {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	return listener
}

func TestAStaleHandoffWithNothingListeningIsReportedAsNotRunning(t *testing.T) {
	forEachUnreachableCommand(t, func(t *testing.T, run unreachableEngineCommand) {
		closed, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		stateDir := handoffToListener(t, closed.Addr())
		_ = closed.Close()
		var stderr strings.Builder

		code := run(context.Background(), stateDir, &http.Client{}, &stderr)

		if code != 1 || !strings.Contains(stderr.String(), "sshc is not running; run sshc to start it in the background") {
			t.Fatalf("exit = %d, stderr = %q; want 1 and the advice to run sshc", code, stderr.String())
		}
	})
}

// 終わる処理を経ずに消えた engine は handoff を残す。--json でも、無い engine と同じ種別にする。
func TestAnEngineThatIsGoneHasTheSameJSONKindWithOrWithoutItsHandoff(t *testing.T) {
	closed, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	_ = closed.Close()
	for name, stateDir := range map[string]string{"no handoff": t.TempDir(), "stale handoff": handoffToListener(t, closed.Addr())} {
		t.Run(name, func(t *testing.T) {
			var statusOutput, terminalOutput strings.Builder
			runStatus(context.Background(), commandEnvironment{stateDir: stateDir, client: &http.Client{}, stdout: &statusOutput, stderr: io.Discard}, true)
			runTerminal(context.Background(), terminalInvocation{Action: terminalList, JSON: true},
				commandEnvironment{stateDir: stateDir, client: &http.Client{}, stdout: &terminalOutput, stderr: io.Discard})
			for command, output := range map[string]string{"status": statusOutput.String(), "terminal list": terminalOutput.String()} {
				if failure := decodeCommandFailure(t, output); failure.Kind != "engine_not_running" || !failure.Retryable {
					t.Errorf("%s: failure = %+v, want a retryable engine_not_running", command, failure)
				}
			}
		})
	}
}

func TestAnEngineAddressThatNeverAnswersIsReportedAsNotResponding(t *testing.T) {
	forEachUnreachableCommand(t, func(t *testing.T, run unreachableEngineCommand) {
		stateDir := handoffToListener(t, silentListener(t).Addr())
		var stderr strings.Builder

		code := run(context.Background(), stateDir, &http.Client{Timeout: silentEngineClientTimeout}, &stderr)

		if code != 1 || !strings.Contains(stderr.String(), errEngineNotResponding.Error()) {
			t.Fatalf("exit = %d, stderr = %q; want 1 and %q", code, stderr.String(), errEngineNotResponding)
		}
	})
}

func TestCtrlCWhileCheckingTheEngineEndsWith130AndNoAdvice(t *testing.T) {
	for name, run := range unreachableEngineCommands {
		t.Run(name, func(t *testing.T) {
			listener := silentListener(t)
			stateDir := handoffToListener(t, listener.Addr())
			ctx, interrupt := context.WithCancel(context.Background())
			defer interrupt()
			go func() {
				accepted, err := listener.Accept()
				if err != nil {
					return
				}
				defer func() { _ = accepted.Close() }()
				interrupt()
				<-ctx.Done()
			}()
			var stderr strings.Builder

			code := run(ctx, stateDir, &http.Client{}, &stderr)

			if code != 130 || stderr.Len() != 0 {
				t.Fatalf("exit = %d, stderr = %q; want 130 and nothing", code, stderr.String())
			}
		})
	}
}
