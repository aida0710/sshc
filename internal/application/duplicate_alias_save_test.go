package application

import (
	"crypto/rand"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sshc/internal/remoteengine"
)

// unusedR100 と usedR100 は、どちらも r100 を宣言する。接続には、Include で先に読まれる usedR100 の値が使われる。
const (
	unusedR100 = "Include conf.d/*.conf\n\nHost r100\n\tHostName unused.example\n\nHost inner\n\tHostName inner.example\n\tProxyJump r100\n"
	usedR100   = "Host r100\n\tHostName used.example\n"
)

// newDuplicateAliasHarness は、r100 を 2 つのファイルで宣言し、パスワードと起動スニペットを割り当てた環境を作る。
func newDuplicateAliasHarness(t *testing.T) startupRemovalHarness {
	t.Helper()
	harness := newStartupRemovalHarness(t, unusedR100, "r100")
	lab := filepath.Join(harness.workspace.Root(), "conf.d", "lab.conf")
	if err := harness.workspace.EnsureDirectory(filepath.Dir(lab)); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(lab, []byte(usedR100), 0o600); err != nil {
		t.Fatal(err)
	}
	setPasswordForCurrentTarget(t, harness.connectionUpdateHarness, "r100", "used-password")
	return harness
}

// assertAssigned は、パスワードと起動スニペットが、どちらも alias に割り当てられていて使えることを確かめる。
func (h startupRemovalHarness) assertAssigned(t *testing.T, alias string) {
	t.Helper()
	if got := passwordForCurrentTarget(t, h.service, h.secrets, alias); got != "used-password" {
		t.Errorf("password of %s = %q, want the one assigned to the connection in use", alias, got)
	}
	if !h.hasStartup(t, alias) {
		t.Errorf("%s lost its startup snippet", alias)
	}
}

// 使われていない方の名前を変えても、r100 の接続先は変わらない。踏み台の名前と割り当てまで新しい名前へ移すと、踏み台が
// 使っていなかったホストに変わり、r100 の割り当ては無くなる。
func TestRenamingAnUnusedDuplicateLeavesTheJumpsAndAssignmentsOfTheConnectionInUse(t *testing.T) {
	harness := newDuplicateAliasHarness(t)

	if _, err := harness.service.SaveWithSecrets(EditRequest{
		Kind: EditRename, Path: "config", Base: unusedR100, Alias: "r100", NewAlias: "r100-old",
	}); err != nil {
		t.Fatal(err)
	}
	config := readFile(t, harness.workspace, "config")
	if !strings.Contains(config, "Host r100-old\n") || !strings.Contains(config, "\tProxyJump r100\n") {
		t.Errorf("config after the rename:\n%s", config)
	}
	harness.assertAssigned(t, "r100")
	if harness.hasStartup(t, "r100-old") {
		t.Error("the unused connection took over the startup snippet")
	}
}

// リモートセッションの一覧も、割り当てと同じく、接続に使われるブロックの名前に付いていく。
func TestTheRemoteSessionFollowsOnlyTheDuplicateInUse(t *testing.T) {
	for name, test := range map[string]struct {
		path, base string
		want       string
	}{
		"the unused one": {path: "config", base: unusedR100, want: "r100"},
		"the one in use": {path: "conf.d/lab.conf", base: usedR100, want: "mirage"},
	} {
		t.Run(name, func(t *testing.T) {
			harness := newDuplicateAliasHarness(t)
			remoteSessions := remoteengine.NewStore(remoteengine.StoreOptions{Workspace: harness.workspace, Transactions: harness.manager, Random: rand.Reader})
			if err := remoteSessions.AddEngine(remoteengine.RunTarget{ID: "r100", Alias: "r100"}); err != nil {
				t.Fatal(err)
			}
			harness.service.SetRemoteSessions(remoteSessions)

			if _, err := harness.service.SaveWithSecrets(EditRequest{
				Kind: EditRename, Path: test.path, Base: test.base, Alias: "r100", NewAlias: "mirage",
			}); err != nil {
				t.Fatal(err)
			}

			if listed, err := remoteSessions.Engines(); err != nil || len(listed) != 1 || listed[0].Alias != test.want {
				t.Errorf("remote sessions = %v, %v, want %s", listed, err, test.want)
			}
		})
	}
}

func TestRenamingTheDuplicateInUseCarriesItsJumpsAndAssignments(t *testing.T) {
	harness := newDuplicateAliasHarness(t)

	if _, err := harness.service.SaveWithSecrets(EditRequest{
		Kind: EditRename, Path: "conf.d/lab.conf", Base: usedR100, Alias: "r100", NewAlias: "r100-lab",
	}); err != nil {
		t.Fatal(err)
	}
	if config := readFile(t, harness.workspace, "config"); !strings.Contains(config, "\tProxyJump r100-lab\n") {
		t.Errorf("config after the rename:\n%s", config)
	}
	if got := passwordForCurrentTarget(t, harness.service, harness.secrets, "r100-lab"); got != "used-password" {
		t.Errorf("password of r100-lab = %q, want it to follow the connection in use", got)
	}
}

func TestRemovingAnUnusedDuplicateKeepsTheAssignmentsOfTheConnectionInUse(t *testing.T) {
	withoutR100 := strings.Replace(unusedR100, "Host r100\n\tHostName unused.example\n\n", "", 1)
	for name, request := range map[string]EditRequest{
		"delete": {
			Kind: EditDeleteHosts, Hosts: []HostIdentity{{Path: "config", Alias: "r100"}},
			Bases: []FileBase{{Path: "config", Base: unusedR100}},
		},
		"edit the file": {Kind: EditFileRaw, Path: "config", Base: unusedR100, Raw: withoutR100},
		"edit the block": {
			Kind: EditBlockRaw, Path: "config", Base: unusedR100, Alias: "r100", Raw: "Host mirage\n\tHostName unused.example\n",
		},
	} {
		t.Run(name, func(t *testing.T) {
			harness := newDuplicateAliasHarness(t)
			if _, err := harness.service.SaveWithSecrets(request); err != nil {
				t.Fatal(err)
			}
			harness.assertAssigned(t, "r100")
		})
	}
}
