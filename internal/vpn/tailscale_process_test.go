package vpn

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// joinTailnetScript は、tailscale の代わりに、受け取った引数とキーのファイルの中身を書き出す
// 関数を置いて、tailnet への参加の手順を走らせる。$2 はキー、$3 は tailscale up の終了コードで
// ある。
func joinTailnetScript(t *testing.T) string {
	t.Helper()
	return agentFunctions(t, "wait_for_step") + `
runtime=$1
backend_directory=$runtime
. "$runtime/backend.sh"
printf '%s' "$2" >"$tailscale_auth_key_file"
up_status=$3
tailscale_hostname=sshc-office
tailscale_tags=tag:sshc
tailscale_accept_routes=true
tailscale_login_server=
timeout_seconds() { echo 1; }
wait_for_address() { return 0; }
tailscale() {
	printf 'argument=%s\n' "$@"
	printf 'key=%s\n' "$(cat "$tailscale_auth_key_file")"
	return "$up_status"
}
fail() { printf 'reason=%s\n' "$1"; }
join_tailnet
cat "$runtime/tailscale-up.log"
if [ -e "$tailscale_auth_key_file" ]; then echo key-file-left; fi
`
}

// キーは、ファイルで tailscale up に渡り、引数には載らない。参加したら消える。
func TestTheTailscaleKeyReachesTailscaleUpInAFileOnly(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the container backend requires a POSIX shell")
	}
	directory := t.TempDir()
	stageBackendScript(t, directory, Tailscale)
	key := tailscaleAuthKeyArgument(tailscaleOAuthSecret)

	output := runBackendScript(t, joinTailnetScript(t), directory, key, "0")

	var arguments []string
	for _, line := range strings.Split(output, "\n") {
		if argument, found := strings.CutPrefix(line, "argument="); found {
			arguments = append(arguments, argument)
		}
	}
	want := []string{
		"--socket=" + filepath.Join(directory, "tailscaled.sock"), "up",
		"--auth-key=file:" + filepath.Join(directory, "tailscale-auth-key"), "--hostname=sshc-office",
		"--accept-dns=false", "--accept-routes=true", "--netfilter-mode=off", "--timeout=1s",
		"--advertise-tags=tag:sshc",
	}
	if strings.Join(arguments, " ") != strings.Join(want, " ") {
		t.Fatalf("tailscale の引数 = %q, want %q", arguments, want)
	}
	if !strings.Contains(output, "key="+key+"\n") {
		t.Fatalf("キーのファイルの中身が、渡したキーではない:\n%s", output)
	}
	if strings.Contains(output, "key-file-left") || strings.Contains(output, "reason=") {
		t.Fatalf("参加したあとにキーのファイルが残ったか、失敗として扱った:\n%s", output)
	}
}

// 参加できなかったときも、キーのファイルを残さず、参加の失敗を理由にする。
func TestAFailedJoinRemovesTheTailscaleKeyAndSaysWhy(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the container backend requires a POSIX shell")
	}
	directory := t.TempDir()
	stageBackendScript(t, directory, Tailscale)

	output := runBackendScript(t, joinTailnetScript(t), directory, tailscaleAuthKey, "1")

	if !strings.Contains(output, "reason="+string(FailureTailscale)) {
		t.Fatalf("参加の失敗を理由にしていない:\n%s", output)
	}
	if strings.Contains(output, "key-file-left") {
		t.Fatalf("失敗したあとにキーのファイルが残った:\n%s", output)
	}
	if _, err := os.Stat(filepath.Join(directory, "tailscale-auth-key")); !os.IsNotExist(err) {
		t.Fatalf("キーのファイルが残った: %v", err)
	}
}
