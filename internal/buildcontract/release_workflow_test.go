package buildcontract

import (
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"
)

func releaseWorkflowPath() string {
	return filepath.Join(workflowsDirectory(), "release.yml")
}

func readReleaseWorkflow(t *testing.T) (workflowDocument, string) {
	t.Helper()
	return readWorkflowFile(t, releaseWorkflowPath())
}

// ビルドの job は、タグの時点のコードと依存を実行する。そこに書き込み権限やOIDC tokenが
// あると、ビルド中に動いたコードがreleaseやattestationを書き換えられる。書き込み権限は、
// attestationを作ってdraftを用意するstage-releaseと、draftを公開するpublishだけに渡す。
// verify-sourceはCIの結果を読むので、workflow全体にactions: readを置く。
func TestReleaseWorkflowGrantsWritePermissionsOnlyToThePublishingJobs(t *testing.T) {
	workflow, _ := readReleaseWorkflow(t)
	for _, problem := range validateWorkflowPermissions(workflow, workflowPermissionContract{
		workflow: map[string]string{"actions": "read", "contents": "read"},
		writers: map[string]map[string]string{
			"stage-release": {"attestations": "write", "contents": "write", "id-token": "write"},
			"publish":       {"contents": "write"},
		},
	}) {
		t.Error(problem)
	}
}

// 自動公開はタグだけで、手動復旧も既存タグを必須入力にする。
//
// ここに branch の引き金が混ざると、main への push がそのままリリースになる。
// 手動復旧は保護タグを動かせない場合に必要だが、入力タグをcheckoutし、そのcommitの
// main祖先性と成功CIを再検証しなければ、未検証のmainを公開できてしまう。
func TestReleaseWorkflowRequiresAValidatedTagForAutomaticAndManualRuns(t *testing.T) {
	_, source := readReleaseWorkflow(t)

	trigger := withoutYAMLComments(source)
	if !strings.Contains(trigger, `tags: ["v*"]`) {
		t.Error("the release workflow does not trigger on v* tags")
	}
	if strings.Contains(trigger, "branches:") {
		t.Error("the release workflow triggers on a branch; every push to it would publish")
	}
	for _, required := range []string{
		"workflow_dispatch:",
		"tag:",
		"required: true",
		`RELEASE_TAG: ${{ inputs.tag || github.ref_name }}`,
		`ref: ${{ env.RELEASE_TAG }}`,
		`RELEASE_SHA=$(git rev-parse "$RELEASE_TAG^{commit}")`,
		"scripts/ci/verify-release-source.sh",
	} {
		if !strings.Contains(trigger, required) {
			t.Errorf("release recovery is missing validated-tag contract %q", required)
		}
	}
}

// mainのRelease workflowを手動で動かして既存のタグを作り直すとき、タグの木にある検査の
// スクリプトを動かすと、検査される側のタグが「mainの祖先か」「同じSHAのCIが成功したか」の
// 中身を決められる。verify-sourceが動かすスクリプトは、workflow自身のコミット
// （github.workflow_sha）を取り出した場所のものに限る。
func TestReleaseSourceGateRunsOnlyTheWorkflowsOwnScripts(t *testing.T) {
	document, _ := readReleaseWorkflow(t)
	verify, present := document.Jobs["verify-source"]
	if !present {
		t.Fatal("the release has no verify-source job")
	}
	gate := ""
	for _, step := range verify.Steps {
		if strings.HasPrefix(step.Uses, "actions/checkout@") && step.With["ref"] == "${{ github.workflow_sha }}" {
			gate, _ = step.With["path"].(string)
		}
	}
	if gate == "" {
		t.Fatal("verify-source does not check out the workflow's own commit into a path of its own")
	}

	scriptCall := regexp.MustCompile(`(?m)(?:^|[\s;&|(])((?:[\w.-]+/)*scripts/[\w./-]+)`)
	runsGate := false
	for _, step := range verify.Steps {
		for _, call := range scriptCall.FindAllStringSubmatch(step.Run, -1) {
			script := call[1]
			if !strings.HasPrefix(script, gate+"/") {
				t.Errorf("verify-source step %q runs %s from the tag it is verifying", step.Name, script)
			}
			if script == gate+"/scripts/ci/verify-release-source.sh" {
				runsGate = true
			}
		}
	}
	if !runsGate {
		t.Error("verify-source does not run verify-release-source.sh from the workflow's own commit")
	}
}

func TestReleaseWorkflowSerializesEveryVersionAndNeverPromotesBackwards(t *testing.T) {
	_, source := readReleaseWorkflow(t)
	for _, required := range []string{
		"group: release-publication",
		"cancel-in-progress: false",
		"release-channel: ${{ steps.policy.outputs.release_channel }}",
		"promote-latest: ${{ steps.policy.outputs.promote_latest }}",
		`RELEASE_CHANNEL: ${{ needs.verify-source.outputs.release-channel }}`,
		`PROMOTE_LATEST: ${{ needs.verify-source.outputs.promote-latest }}`,
		`[ "$RELEASE_CHANNEL" = stable ] && [ "$PROMOTE_LATEST" = true ]`,
		`-f make_latest="$make_latest"`,
		"the tap already has newer stable",
		`"$GITHUB_EVENT_NAME" != workflow_dispatch`,
		`sort -V | tail -1`,
		`release_channel=prerelease`,
		`a published release already exists`,
	} {
		if !strings.Contains(source, required) {
			t.Errorf("release monotonicity contract lacks %q", required)
		}
	}
}

// gh apiをjqへパイプで渡す手順は、pipefailを付けて動かす。
//
// Linuxのrun手順の既定shellは`bash -e`で、pipefailを含まない。gh apiが何も出力せずに
// 失敗すると、パイプの終了コードはjqの成功になり、空の一覧を「releaseなし」と読む。
// 旧stableの復旧では、公開済みの最大stableが見えなくなり、latestを後退させる。
func TestReleaseStepsStopWhenAPipedGitHubAPICallFails(t *testing.T) {
	document, _ := readReleaseWorkflow(t)
	// 行末の`\`で続く引数を含めて、gh apiの呼び出しがパイプへ出力を渡す形。
	pipedGitHubAPICall := regexp.MustCompile(`gh api(?:[^|\n]|\\\n)*\|`)

	checked := 0
	for id, job := range document.Jobs {
		for _, step := range job.Steps {
			if !pipedGitHubAPICall.MatchString(step.Run) {
				continue
			}
			checked++
			if !strings.Contains(step.Run, "set -euo pipefail") {
				t.Errorf("jobs.%s step %q pipes gh api without pipefail; an API failure with no output would read as no releases",
					id, step.Name)
			}
		}
	}
	if checked == 0 {
		t.Fatal("no release step pipes gh api; this contract no longer matches the workflow")
	}
}

// 束は、それが動く OS の上で作る。
//
// 一台の macOS から四つ作っていたことがあり、そのとき Windows の
// インストーラは存在しなかった。NSIS は Windows でしか組めない。
// この表が縮むと、縮んだぶんが暗黙に配布物から消える。
func TestReleaseWorkflowBuildsEveryPlatformNatively(t *testing.T) {
	document, _ := readReleaseWorkflow(t)

	for job, runner := range map[string]string{
		"macos":   "macos-15",
		"linux":   "ubuntu-24.04",
		"windows": "windows-2025",
		"android": "ubuntu-24.04",
	} {
		found, present := document.Jobs[job]
		if !present {
			t.Errorf("the release has no %s job; that platform would not be published at all", job)
			continue
		}
		if found.RunsOn != runner {
			t.Errorf("%s runs on %q, want %q", job, found.RunsOn, runner)
		}
	}
}

// 一つでも作れなければ、何も公開しない。
//
// 部分的なリリースは、ユーザーから見ると「その OS だけ対応が消えたバージョン」に
// 見える。落ちたことが分かる方がよい。
func TestReleasePublishWaitsForEveryPlatform(t *testing.T) {
	document, _ := readReleaseWorkflow(t)

	stage, present := document.Jobs["stage-release"]
	if !present {
		t.Fatal("the release has no stage-release job")
	}
	for _, required := range []string{"macos", "linux", "windows", "android", "browser-demo"} {
		if !slices.Contains(stage.Needs, required) {
			t.Errorf("stage-release does not wait for %s; an incomplete draft could reach the tap", required)
		}
	}
}

func TestReleasePublishesOnlyAfterTheRequiredHomebrewTap(t *testing.T) {
	document, source := readReleaseWorkflow(t)
	publish, publishPresent := document.Jobs["publish"]
	stage, stagePresent := document.Jobs["stage-release"]
	if !publishPresent || !stagePresent {
		t.Fatal("the release requires stage and publish jobs")
	}
	if !slices.Contains(publish.Needs, "stage-release") {
		t.Error("publish does not refer to the previously verified draft")
	}
	stageSource := jobSection(source, "  stage-release:", "  publish:")
	if !strings.Contains(stageSource, "    environment: release") {
		t.Error("the job that updates Homebrew is not protected by the release environment")
	}
	stagesTap := false
	for _, step := range stage.Steps {
		if strings.Contains(step.Run, "HOMEBREW_TAP_DEPLOY_KEY") && strings.Contains(step.Run, "git push") {
			stagesTap = true
		}
	}
	if !stagesTap {
		t.Error("stage does not update Homebrew before publish")
	}
}

func TestReleaseCollectsTheExactPublicArtifactSet(t *testing.T) {
	_, source := readReleaseWorkflow(t)
	stage := jobSection(source, "  stage-release:", "  publish:")
	if stage == "" {
		t.Fatal("release.yml has no stage-release job")
	}
	for _, required := range []string{
		"install.sh", "install.ps1",
		"sshc-darwin-amd64", "sshc-darwin-arm64",
		"sshc-linux-amd64", "sshc-linux-arm64",
		"sshc-freebsd-amd64", "sshc-freebsd-arm64",
		"sshc-openbsd-amd64", "sshc-openbsd-arm64",
		"sshc-windows-amd64.exe", "sshc-windows-arm64.exe",
		"sshc-android-${RELEASE_TAG}.apk",
		"sshc-demo-${RELEASE_TAG}.tar.gz", "sshc-demo-${RELEASE_TAG}.json",
		`[ "$count" -eq 1 ]`,
		`[ "$count" -eq 13 ]`,
		`cp install.sh dist/install.sh`,
		`sha256sum sshc-* install.sh install.ps1`,
		"dist/install.sh\n",
		`dist/sshc-* dist/install.sh dist/install.ps1 dist/checksums.txt`,
		`"install.sh",`,
		`--verify-tag`,
		`--draft`,
		`jq -e '.[0].draft == true'`,
		`gh api --method DELETE "repos/$GH_REPO/releases/$draft_id"`,
		`.draft == true`,
		`all(.assets[]; .size > 0)`,
		`.prerelease == $expected_prerelease`,
		`release_id=%s`,
	} {
		if !strings.Contains(stage, required) {
			t.Errorf("stage artifact gate is missing %q", required)
		}
	}
	if strings.Contains(stage, `draft=false`) {
		t.Error("the staging job publishes before Homebrew succeeds")
	}
}

// タグのrunは、mainが保存したActionsのキャッシュも復元する。成果物を作るjobで復元すると、
// mainへpushできる者が置いたビルド結果や依存が、Release workflowの検査を経ずに入る。
func TestReleaseJobsDoNotRestoreActionsCaches(t *testing.T) {
	document, _ := readReleaseWorkflow(t)
	for id, job := range document.Jobs {
		for _, step := range job.Steps {
			action, _, _ := strings.Cut(step.Uses, "@")
			switch action {
			case "actions/cache", "actions/cache/restore":
				t.Errorf("job %s restores a cache with %s", id, step.Uses)
			case "actions/setup-go":
				// setup-go は、cache を書かなければ既定で復元する。
				if cache, ok := step.With["cache"]; !ok || cache != false {
					t.Errorf("job %s sets up Go without cache: false", id)
				}
			case "actions/setup-node", "actions/setup-java":
				if cache, ok := step.With["cache"]; ok {
					t.Errorf("job %s restores the %v cache with %s", id, cache, action)
				}
			}
		}
	}
}

// すべてのタグに、バージョン管理されたリリースノートを要求する。
func TestReleaseRequiresVersionControlledNotes(t *testing.T) {
	_, source := readReleaseWorkflow(t)
	stage := jobSection(source, "  stage-release:", "  publish:")
	if stage == "" {
		t.Fatal("release.yml has no stage-release job")
	}
	for _, required := range []string{
		`notes_file="docs/releases/$RELEASE_TAG.md"`,
		`[ ! -f "$notes_file" ]`,
		`--notes-file "$notes_file"`,
	} {
		if !strings.Contains(stage, required) {
			t.Errorf("stage job is missing %q", required)
		}
	}
}

// 署名の無い APK は配布物ではない。
//
// インストールすらできないので、公開しても誰の役にも立たない。debug の鍵で
// 署名するのはもっと悪い。公開されている鍵なので、誰でも「同じアプリの
// 更新」を作れる。だから鍵が無ければ止まり、出来上がったものには
// apksigner が直接聞く。gradle が成功したことは、署名された証拠ではない。
func TestReleaseRefusesAnUnsignedAndroidPackage(t *testing.T) {
	document, source := readReleaseWorkflow(t)

	android, present := document.Jobs["stage-release"]
	if !present {
		t.Fatal("the release has no protected staging job")
	}
	demandsKey, verifies, disablesV4Sidecar := false, false, false
	for _, step := range android.Steps {
		if strings.Contains(step.Run, "ANDROID_KEYSTORE_BASE64") && strings.Contains(step.Run, "exit 1") {
			demandsKey = true
		}
		if strings.Contains(step.Run, "apksigner") && strings.Contains(step.Run, "verify") {
			verifies = true
		}
		if strings.Contains(step.Run, "--v4-signing-enabled false") {
			disablesV4Sidecar = true
		}
	}
	if !demandsKey {
		t.Error("the protected staging job does not stop when no signing key is configured")
	}
	if !verifies {
		t.Error("the protected staging job never verifies the signed APK")
	}
	if !disablesV4Sidecar {
		t.Error("the protected staging job leaves an undistributed V4 .idsig sidecar")
	}
	if !strings.Contains(source, `V[0-9]+(\.[0-9]+)* Signer`) {
		t.Error("the APK signer digest parser does not accept versioned schemes such as V3.0 Signer")
	}
}

// PowerShell は native command の非ゼロ終了で止まらない。
//
// GitHub は step の最後の一つの終了値しか見ないので、前の行が落ちても step は
// 緑になる。実際にそれで、CLI の入っていないインストーラが「ビルド成功」の
// まま次の段へ渡った。捕まえたのは smoke であって、ビルドではない。
//
// 二つ以上の命令を並べる Windows の step は、必ず自分で止まるようにする。
func TestReleaseWindowsStepsStopAtTheFirstFailure(t *testing.T) {
	document, _ := readReleaseWorkflow(t)

	windows, present := document.Jobs["windows"]
	if !present {
		t.Fatal("the release has no windows job")
	}
	for _, step := range windows.Steps {
		commands := 0
		for _, line := range strings.Split(step.Run, "\n") {
			trimmed := strings.TrimSpace(line)
			if trimmed == "" || strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, "$") {
				continue
			}
			commands++
		}
		if commands < 2 {
			continue
		}
		if !strings.Contains(step.Run, "PSNativeCommandUseErrorActionPreference") {
			t.Errorf("the Windows step %q runs %d commands without stopping at the first failure; "+
				"only the last exit code is read, so an earlier failure would pass as green",
				step.Name, commands)
		}
	}
}

// 配るものは、自分が何番かを言えなければならない。
//
// APK の versionName はタグから来ていたが、その中で走る engine（AAR）は誰もバージョンを
// 入れておらず、どのバージョンを配っても自分を "dev" と名乗っていた。通知にも handoff
// にも、`sshc status` にもそう出る。
//
// 二つを別々に渡せば「APK は 0.4.2 だが engine は dev」が作れてしまうので、
// 入力がタグひとつであることをここで見る。
func TestTheAndroidEngineCarriesTheReleasedVersion(t *testing.T) {
	_, source := readReleaseWorkflow(t)

	android := jobSection(source, "  android:", "  stage-release:")
	if android == "" {
		t.Fatal("release.yml に android のジョブが無い")
	}

	if !strings.Contains(android, `ANDROID_VERSION="${RELEASE_TAG#v}"`) {
		t.Error("gomobile bind にタグのバージョンを渡していない。AAR は dev のまま配られる")
	}
	if !strings.Contains(android, `-PsshcVersionName="${RELEASE_TAG#v}"`) {
		t.Error("gradle にタグのバージョンを渡していない")
	}

	makefile, err := os.ReadFile(filepath.Join("..", "..", "Makefile"))
	if err != nil {
		t.Fatal(err)
	}
	// 受け取る側が在ることも見る。workflow が渡していても、Makefile が
	// それを ldflags に載せていなければ、値はどこにも届かない。
	if !strings.Contains(string(makefile), "-X sshc/mobile.version=$(ANDROID_VERSION)") {
		t.Error("Makefile の android-bind が ANDROID_VERSION を ldflags に載せていない")
	}
}

func TestAndroidReleaseRetriesTransientToolchainDownloads(t *testing.T) {
	_, source := readReleaseWorkflow(t)
	android := jobSection(source, "  android:", "  stage-release:")
	for _, command := range []string{
		"scripts/ci/retry.sh go install golang.org/x/mobile/cmd/gobind",
		"scripts/ci/retry.sh make android-bind",
	} {
		if !strings.Contains(android, command) {
			t.Errorf("Android release does not retry %q", command)
		}
	}
}

// gobindはgo.modのgolang.org/x/mobileと同じバージョンで入れる。gomobileはPATH上のgobindを
// バージョンを確かめずに使うので、@latestのgobindがgo.modで固定したgomobileやbind/seqと
// 組み合わさると、手元とCIでAARが変わりうる。
func TestEveryGobindInstallUsesTheVersionPinnedInGoMod(t *testing.T) {
	for _, path := range [][]string{
		{"Makefile"},
		{"docs", "manual-acceptance.md"},
		{".github", "workflows", "ci.yml"},
		{".github", "workflows", "release.yml"},
	} {
		body := readContractFile(t, path...)
		if !strings.Contains(body, "go install golang.org/x/mobile/cmd/gobind") {
			t.Errorf("%s no longer explains how to install gobind", filepath.Join(path...))
		}
		if strings.Contains(body, "cmd/gobind@") {
			t.Errorf("%s installs gobind at a version other than the one go.mod pins", filepath.Join(path...))
		}
	}
}
