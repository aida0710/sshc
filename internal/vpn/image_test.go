package vpn

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"testing"
)

// dockerTestImageName は、VPN の結合テストが作って使うイメージの名前である。イメージを
// 作ると同じ名前のほかのタグを消すので、インストールした sshc のイメージ
// （defaultImageName）と名前を分ける。
const dockerTestImageName = "sshc-vpn-test"

// newDockerTestManager は、結合テストの Manager を作る。結合テストは Linux だけで
// 走るが、名前を分けたことはどの OS のテストでも確かめるので、ここに置く。
func newDockerTestManager(t *testing.T) *Manager {
	t.Helper()
	manager := New(t.TempDir(), os.Getuid(), nil)
	manager.imageName = dockerTestImageName
	// 結合テストは、いまの Dockerfile から作ったイメージを確かめる。公開済みのものは取得しない。
	manager.publishedImage = publishedImage{}
	return manager
}

// イメージを作ったあとに消すのは、この Manager の名前のイメージだけである。結合テストの
// 名前で作ったときに、インストールした sshc の sshc-vpn のイメージへ触れない。
func TestRemovingOtherImagesTouchesOnlyImagesOfTheSameName(t *testing.T) {
	calls := filepath.Join(t.TempDir(), "calls")
	docker := fakeDocker(t, `echo "$*" >>`+calls+`
if [ "$1 $2 $3" = "image ls sshc-vpn-test" ]; then
	printf '%s\n' sshc-vpn-test:current sshc-vpn-test:stale
fi
`)
	manager := &Manager{docker: docker, imageName: dockerTestImageName}

	manager.removeOtherImages(context.Background(), "sshc-vpn-test:current")

	contents, err := os.ReadFile(calls)
	if err != nil {
		t.Fatal(err)
	}
	got := strings.Split(strings.TrimSpace(string(contents)), "\n")
	want := []string{"image ls sshc-vpn-test --format {{.Repository}}:{{.Tag}}", "image rm sshc-vpn-test:stale"}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("docker に渡した引数 = %q, want %q", got, want)
	}
}

// 結合テストの Manager は、インストールした sshc と違う名前のイメージを使う。
func TestTheDockerTestsUseTheirOwnImageName(t *testing.T) {
	if manager := newDockerTestManager(t); manager.imageName == defaultImageName {
		t.Fatalf("結合テストのイメージの名前が %q で、インストールした sshc と同じ", manager.imageName)
	}
	if manager := New(t.TempDir(), 1000, nil); manager.imageName != defaultImageName {
		t.Fatalf("New のイメージの名前 = %q, want %q", manager.imageName, defaultImageName)
	}
}

// CI は scripts/ci/vpn-image-tag.sh が出すタグでイメージを先に組み立てる。タグが
// エンジンと食い違うと、結合テストはそのイメージを見つけられず、Ubuntu の snapshot から
// 組み立て直す。
func TestTheCIImageTagScriptMatchesTheEngine(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("このスクリプトは Linux の runner で走る")
	}
	printed, err := exec.Command("bash", "../../scripts/ci/vpn-image-tag.sh", "container").Output()
	if err != nil {
		t.Fatalf("vpn-image-tag.sh: %v", err)
	}
	want, err := imageTag()
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.TrimSpace(string(printed)); got != want {
		t.Fatalf("vpn-image-tag.sh printed %q, the engine tags the image %q", got, want)
	}
}

// imagelessDocker は、イメージが無い docker である。呼ばれた引数を calls へ1行ずつ書き、
// pull は pullExit で終わる。
func imagelessDocker(t *testing.T, calls string, pullExit int) dockerCommand {
	t.Helper()
	return fakeDocker(t, `echo "$*" >>`+calls+`
case "$1" in
image) if [ "$2" = inspect ]; then echo 'Error response from daemon: No such image: x' >&2; exit 1; fi ;;
pull) exit `+strconv.Itoa(pullExit)+` ;;
esac
exit 0
`)
}

const examplePublishedReference = "ghcr.io/example/sshc-vpn@sha256:1111111111111111111111111111111111111111111111111111111111111111"

// publishedForThisBuild は、この sshc の中身と同じタグで公開されたイメージを返す。
func publishedForThisBuild(t *testing.T) publishedImage {
	t.Helper()
	tag, err := imageTag()
	if err != nil {
		t.Fatal(err)
	}
	return publishedImage{tag: tag, reference: examplePublishedReference}
}

// イメージが無いマシンは、公開済みのイメージを取得して使い、このマシンでは作らない。作成は
// snapshot.ubuntu.com の障害のあいだ終わらない。
func TestAMachineWithoutTheImagePullsThePublishedOneInsteadOfBuilding(t *testing.T) {
	calls := filepath.Join(t.TempDir(), "calls")
	manager := &Manager{docker: imagelessDocker(t, calls, 0), imageName: defaultImageName, publishedImage: publishedForThisBuild(t)}

	local, err := manager.ensureImage(context.Background(), func(StartPhase) {})

	if err != nil {
		t.Fatalf("ensureImage = %v", err)
	}
	called := strings.Join(dockerCalls(t, calls), "\n") + "\n"
	for _, want := range []string{
		"pull " + examplePublishedReference + "\n",
		"tag " + examplePublishedReference + " " + local + "\n",
		// 取得元の名前は外す。残すと、古いイメージを消しても、この名前でイメージが残る。
		"image rm " + examplePublishedReference + "\n",
	} {
		if !strings.Contains(called, want) {
			t.Fatalf("docker に %q を頼まなかった:\n%s", want, called)
		}
	}
	if strings.Contains(called, "build") {
		t.Fatalf("取得できたのに作成した:\n%s", called)
	}
}

// 公開済みのイメージを取得できない（レジストリに届かない、このアーキテクチャのものが無い）
// マシンは、このマシンで作る。
func TestAMachineThatCannotPullThePublishedImageBuildsIt(t *testing.T) {
	calls := filepath.Join(t.TempDir(), "calls")
	manager := &Manager{docker: imagelessDocker(t, calls, 1), imageName: defaultImageName, publishedImage: publishedForThisBuild(t)}

	if _, err := manager.ensureImage(context.Background(), func(StartPhase) {}); err != nil {
		t.Fatalf("ensureImage = %v", err)
	}

	if called := strings.Join(dockerCalls(t, calls), "\n") + "\n"; !strings.Contains(called, "build --tag") {
		t.Fatalf("取得できなかったのに作成しなかった:\n%s", called)
	}
}

// 公開済みのイメージが別の中身（Dockerfile を変える前のもの）なら、取得しない。この sshc が
// 知らない中身のコンテナに、設定とシークレットを渡さない。
func TestAPublishedImageOfOtherContentsIsNotPulled(t *testing.T) {
	calls := filepath.Join(t.TempDir(), "calls")
	stale := publishedImage{tag: "000000000000", reference: examplePublishedReference}
	manager := &Manager{docker: imagelessDocker(t, calls, 0), imageName: defaultImageName, publishedImage: stale}

	if _, err := manager.ensureImage(context.Background(), func(StartPhase) {}); err != nil {
		t.Fatalf("ensureImage = %v", err)
	}

	called := strings.Join(dockerCalls(t, calls), "\n") + "\n"
	if strings.Contains(called, "pull") || !strings.Contains(called, "build --tag") {
		t.Fatalf("別の中身の公開済みのイメージを取得したか、作成しなかった:\n%s", called)
	}
}

// sshc が取得するイメージは digest で固定する。タグは書き換えられる。
func TestThePublishedImageIsPinnedByDigest(t *testing.T) {
	pinned := regexp.MustCompile(`^ghcr\.io/aida0710/sshc-vpn@sha256:[0-9a-f]{64}$`)
	if !pinned.MatchString(defaultPublishedImage.reference) {
		t.Fatalf("取得元 %q が digest で固定されていない", defaultPublishedImage.reference)
	}
	if manager := New(t.TempDir(), 1000, nil); manager.publishedImage != defaultPublishedImage {
		t.Fatalf("New の公開済みのイメージ = %+v, want %+v", manager.publishedImage, defaultPublishedImage)
	}
}
