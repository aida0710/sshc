//go:build linux

package vpn

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"sshc/internal/testwait"
)

// Tailscale のルートを、本物のコンテナと本物の tailnet で確かめる。コントロールサーバーには、
// テストの中で立てた Headscale を使う。OAuthクライアントのシークレットを認証キーへ交換する
// 相手は Tailscale にしか無いので、ここでは認証キーで参加する。
// SSHC_VPN_DOCKER_TEST=1 のときだけ走る。

// headscaleImage は、テストで立てるコントロールサーバーのイメージである。タグに加えて digest で
// 固定する。digest は amd64 と arm64 をまとめた一覧のものである。
const headscaleImage = "headscale/headscale:v0.29.8@sha256:f549a444481d7ab0ad8b506a7ee43cadb00001a20fbaec34b56f8ccb136735e0"

// headscalePort は、Headscale が待ち受けるポートである。
const headscalePort = 8080

// tailnetPeerHostname は、tailnet の中で接続先になるマシンの名前である。
const tailnetPeerHostname = "pelican"

// tailnetWait は、Headscale の起動と、マシンの参加や削除が tailnet の一覧に現れるのを待つ
// 上限である。イメージを取得してから起動するので、ルートの起動より長く待つ。
const tailnetWait = 2 * time.Minute

// tailnetResolver は、tailscaled が tailnet の名前に答えるアドレスである。
const tailnetResolver = "100.100.100.100"

// headscaleConfiguration は、Headscale の設定である。
//
// 中継サーバー（DERP）は、Headscale に内蔵のものを名前だけ有効にする。マシンどうしは Docker の
// 同じネットワークにいて直接届くので、中継は使わない。server_url の名前は、テストのどこからも
// 名前解決しない。マシンは、起動してから分かる Headscale のアドレスで参加する。
const headscaleConfiguration = `server_url: http://headscale.test:8080
listen_addr: 0.0.0.0:8080
metrics_listen_addr: 127.0.0.1:9090
grpc_listen_addr: 127.0.0.1:50443
noise:
  private_key_path: /var/lib/headscale/noise_private.key
prefixes:
  v4: 100.64.0.0/10
  v6: fd7a:115c:a1e0::/48
derp:
  server:
    enabled: true
    region_id: 999
    region_code: test
    region_name: test
    stun_listen_addr: 0.0.0.0:3478
    private_key_path: /var/lib/headscale/derp_server_private.key
    automatically_add_embedded_derp_region: true
    ipv4: 127.0.0.1
  urls: []
  paths: []
  auto_update_enabled: false
disable_check_updates: true
database:
  type: sqlite
  sqlite:
    path: /var/lib/headscale/db.sqlite
policy:
  mode: file
  path: ""
dns:
  magic_dns: true
  base_domain: tailnet.test
  override_local_dns: false
  nameservers:
    global: []
unix_socket: /var/run/headscale/headscale.sock
`

// testTailnet は、テストの中で立てた tailnet である。
type testTailnet struct {
	manager *Manager
	// headscale は、Headscale のコンテナの名前である。
	headscale string
	// loginServer は、マシンが参加するのに使う Headscale の URL である。
	loginServer string
	// headscaleAddress は、Docker の通常のネットワークでの Headscale のアドレスである。tailnet の
	// 中のアドレスではない。
	headscaleAddress string
	// authKey は、何度でも使える、ephemeral のマシンを作る認証キーである。
	authKey string
}

// startTestTailnet は、Headscale を立て、接続先になるマシンを1台参加させる。
func startTestTailnet(t *testing.T, manager *Manager, ctx context.Context) testTailnet {
	t.Helper()
	requireHostDevice(t, "/dev/net/tun")
	image, err := manager.ensureImage(ctx, ignorePhases)
	if err != nil {
		t.Fatalf("イメージを用意できない: %v", err)
	}
	tailnet := testTailnet{manager: manager, headscale: fmt.Sprintf("sshc-vpn-test-headscale-%d", os.Getpid())}
	configuration := t.TempDir()
	if err := os.WriteFile(filepath.Join(configuration, "config.yaml"), []byte(headscaleConfiguration), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.docker.output(ctx, "run", "--detach", "--name", tailnet.headscale, "--network", "bridge",
		"--volume", configuration+":/etc/headscale:ro",
		"--tmpfs", "/var/lib/headscale", "--tmpfs", "/var/run/headscale",
		headscaleImage, "serve"); err != nil {
		t.Fatalf("Headscale を起動できない: %v", err)
	}
	t.Cleanup(func() { tailnet.remove(t, tailnet.headscale, "Headscale") })
	tailnet.headscaleAddress = tailnet.bridgeAddress(t, ctx, tailnet.headscale)
	tailnet.loginServer = fmt.Sprintf("http://%s:%d", tailnet.headscaleAddress, headscalePort)
	tailnet.authKey = tailnet.newAuthKey(t, ctx)
	tailnet.startPeer(t, ctx, image)
	return tailnet
}

// remove は、テストが立てたコンテナを消す。失敗した検査では、先にログを残す。
func (tailnet testTailnet) remove(t *testing.T, container, subject string) {
	if t.Failed() {
		logs, _ := tailnet.manager.docker.combined(context.Background(), "logs", "--tail", "40", container)
		t.Logf("%sのログ:\n%s", subject, logs)
	}
	_, _ = tailnet.manager.docker.output(context.Background(), "rm", "--force", container)
}

func (tailnet testTailnet) bridgeAddress(t *testing.T, ctx context.Context, container string) string {
	t.Helper()
	address, err := tailnet.manager.docker.output(ctx, "container", "inspect", "--format",
		"{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}", container)
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSpace(address)
}

// headscaleCommand は、Headscale のコンテナの中で headscale のコマンドを実行する。
func (tailnet testTailnet) headscaleCommand(ctx context.Context, arguments ...string) (string, error) {
	return tailnet.manager.docker.output(ctx, append([]string{"exec", tailnet.headscale, "headscale"}, arguments...)...)
}

// newAuthKey は、ユーザーを作り、そのユーザーの認証キーを作る。Headscale が起動し終わるまでは
// コマンドが失敗するので、通るまで待つ。
func (tailnet testTailnet) newAuthKey(t *testing.T, ctx context.Context) string {
	t.Helper()
	// Headscale が起動するまで待つ。
	testwait.UntilWithin(t, tailnetWait, func() bool {
		_, err := tailnet.headscaleCommand(ctx, "users", "create", "fixture")
		return err == nil
	})
	users, err := tailnet.headscaleCommand(ctx, "users", "list", "--output", "json")
	if err != nil {
		t.Fatalf("Headscale のユーザーを読めない: %v", err)
	}
	var listed []struct {
		ID int `json:"id"`
	}
	if err := json.Unmarshal([]byte(users), &listed); err != nil || len(listed) != 1 {
		t.Fatalf("Headscale のユーザー = %s（%v）", users, err)
	}
	created, err := tailnet.headscaleCommand(ctx, "preauthkeys", "create", "--user", fmt.Sprint(listed[0].ID),
		"--reusable", "--ephemeral", "--output", "json")
	if err != nil {
		t.Fatalf("認証キーを作れない: %v", err)
	}
	var authKey struct {
		Key string `json:"key"`
	}
	if err := json.Unmarshal([]byte(created), &authKey); err != nil || authKey.Key == "" {
		t.Fatalf("認証キー = %s（%v）", created, err)
	}
	return authKey.Key
}

// startPeer は、tailnet の中で接続先になるマシンを1台立てる。
//
// 同じイメージを使うが、entrypoint を差し替えて、tailscaled と、返事をするだけのサービスを
// 動かす。tailscaled は、トンネルのデバイスを使わない動かし方にする。tailnet から届いた接続は、
// tailscaled がこのコンテナの 127.0.0.1 へ渡す。
func (tailnet testTailnet) startPeer(t *testing.T, ctx context.Context, image string) {
	t.Helper()
	name := fmt.Sprintf("sshc-vpn-test-tailnet-peer-%d", os.Getpid())
	script := strings.Join([]string{
		"set -eu",
		"tailscaled --state=mem: --tun=userspace-networking --no-logs-no-support >/tmp/tailscaled.log 2>&1 &",
		"while [ ! -S /var/run/tailscale/tailscaled.sock ]; do sleep 1; done",
		"tailscale up --login-server=" + tailnet.loginServer + " --auth-key=" + tailnet.authKey +
			" --hostname=" + tailnetPeerHostname + " --timeout=60s",
		fmt.Sprintf("exec socat TCP-LISTEN:%d,fork,reuseaddr SYSTEM:'echo tunnelled'", echoPort),
	}, "\n")
	if _, err := tailnet.manager.docker.output(ctx, "run", "--detach", "--name", name, "--network", "bridge",
		"--entrypoint", "sh", image, "-c", script); err != nil {
		t.Fatalf("tailnet のマシンを起動できない: %v", err)
	}
	t.Cleanup(func() { tailnet.remove(t, name, "tailnet のマシン") })
	// 接続先のマシンが tailnet に参加するまで待つ。
	testwait.UntilWithin(t, tailnetWait, func() bool {
		return tailnet.hasMachine(ctx, tailnetPeerHostname)
	})
}

// hasMachine は、tailnet の一覧に、その名前のマシンがあるかを返す。
func (tailnet testTailnet) hasMachine(ctx context.Context, hostname string) bool {
	nodes, err := tailnet.headscaleCommand(ctx, "nodes", "list", "--output", "json")
	if err != nil {
		return false
	}
	var listed []struct {
		GivenName string `json:"given_name"`
	}
	if json.Unmarshal([]byte(nodes), &listed) != nil {
		return false
	}
	for _, node := range listed {
		if node.GivenName == hostname {
			return true
		}
	}
	return false
}

// route は、この tailnet に参加するプロファイルとシークレットを作る。
func (tailnet testTailnet) route(name, authKey string) (Profile, Secrets) {
	profile := Profile{
		Name: name, Backend: Tailscale, DNS: []string{tailnetResolver},
		Tailscale: &TailscaleSettings{LoginServer: tailnet.loginServer},
	}
	return profile, Secrets{Tailscale: &TailscaleSecrets{AuthKey: authKey}}
}

// tailnet のマシンへ、短い名前でも、tailnet の中のアドレスでも届く。キーはコンテナに残らず、
// ルートを止めると、マシンは tailnet の一覧から消える。
func TestAConnectionReachesATailnetMachineThroughTailscale(t *testing.T) {
	manager, ctx := requireDockerTest(t)
	tailnet := startTestTailnet(t, manager, ctx)
	profile, secrets := tailnet.route("ts-reach", tailnet.authKey)
	t.Cleanup(func() { _ = manager.Stop(context.Background(), profile.Name) })

	requireAnswer(t, manager, ctx, dialTarget{profile: profile, secrets: secrets,
		address: fmt.Sprintf("%s:%d", tailnetPeerHostname, echoPort)}, "tunnelled")

	container := manager.containerName(profile.Name)
	peerAddress, err := manager.docker.output(ctx, "exec", container, "tailscale",
		"--socket="+agentRuntimeDirectory+"/tailscaled.sock", "ip", "-4", tailnetPeerHostname)
	if err != nil {
		t.Fatalf("接続先の tailnet の中のアドレスを読めない: %v", err)
	}
	requireAnswer(t, manager, ctx, dialTarget{profile: profile, secrets: secrets,
		address: fmt.Sprintf("%s:%d", strings.TrimSpace(peerAddress), echoPort)}, "tunnelled")

	files, err := manager.docker.output(ctx, "exec", container, "ls", agentRuntimeDirectory)
	if err != nil || strings.Contains(files, "auth-key") {
		t.Fatalf("キーのファイルがコンテナに残っている: %v\n%s", err, files)
	}
	if !tailnet.hasMachine(ctx, tailscaleHostname(profile.Name)) {
		t.Fatalf("ルートのマシンが tailnet の一覧に無い")
	}
	if err := manager.Stop(ctx, profile.Name); err != nil {
		t.Fatalf("Stop = %v", err)
	}
	// 止めたルートのマシンが tailnet の一覧から消えるまで待つ。
	testwait.UntilWithin(t, tailnetWait, func() bool {
		return !tailnet.hasMachine(ctx, tailscaleHostname(profile.Name))
	})
}

// tailnet の外の接続先は、Docker の通常のネットワークで届く相手でも断る。
func TestTailscaleRefusesADestinationOutsideTheTailnet(t *testing.T) {
	manager, ctx := requireDockerTest(t)
	tailnet := startTestTailnet(t, manager, ctx)
	profile, secrets := tailnet.route("ts-outside", tailnet.authKey)
	t.Cleanup(func() { _ = manager.Stop(context.Background(), profile.Name) })

	connection, err := manager.Dial(ctx, DialRequest{
		Profile: profile.Name, Source: fixedRoute(profile, secrets),
		Address: fmt.Sprintf("%s:%d", tailnet.headscaleAddress, headscalePort),
	})
	if err == nil {
		_ = connection.Close()
		t.Fatal("tailnet の外の接続先へ接続した")
	}

	var failure *TargetFailure
	if !errors.As(err, &failure) || failure.Reason != FailureTargetOutsideTailnet {
		t.Fatalf("Dial = %v, want %s", err, FailureTargetOutsideTailnet)
	}
	// 断ったあとも、tailnet のマシンへは届く。
	requireAnswer(t, manager, ctx, dialTarget{profile: profile, secrets: secrets,
		address: fmt.Sprintf("%s:%d", tailnetPeerHostname, echoPort)}, "tunnelled")
}

// コントロールサーバーが受け付けないキーでは、参加できなかった理由を返し、キーをログに出さない。
func TestAKeyTheTailnetRefusesSaysTailscaleFailed(t *testing.T) {
	manager, ctx := requireDockerTest(t)
	tailnet := startTestTailnet(t, manager, ctx)
	refusedKey := "hskey-auth-fixtureNotIssuedByThisTailnet"
	profile, secrets := tailnet.route("ts-refused", refusedKey)
	t.Cleanup(func() { _ = manager.Stop(context.Background(), profile.Name) })

	connection, err := manager.Dial(ctx, DialRequest{
		Profile: profile.Name, Source: fixedRoute(profile, secrets),
		Address: fmt.Sprintf("%s:%d", tailnetPeerHostname, echoPort),
	})
	if err == nil {
		_ = connection.Close()
		t.Fatal("受け付けないキーで接続した")
	}

	requireFailureReason(t, err, FailureTailscale)
	if logs := requireLogs(t, manager, ctx, profile.Name, secrets); strings.Contains(logs, refusedKey) {
		t.Fatalf("ログにキーが現れた:\n%s", logs)
	}
}
