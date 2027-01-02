package application

import (
	"crypto/rand"
	"errors"
	"slices"
	"testing"

	"sshc/internal/remoteengine"
)

// リモートセッションの一覧は、ID と接続名の組を持つ。あとから足したものがあるときに、このファイルだけを前の中身へ戻すと、
// ID が別の接続先を指し、画面が残していた選択が別のマシンへ届く。
func TestTheRemoteSessionListIsNotRestoredFromTheHistoryOfARename(t *testing.T) {
	harness := newDuplicateAliasHarness(t)
	remoteSessions := remoteengine.NewStore(remoteengine.StoreOptions{Workspace: harness.workspace, Transactions: harness.manager, Random: rand.Reader})
	if err := remoteSessions.AddEngine(remoteengine.RunTarget{ID: "id-of-r100", Alias: "r100"}); err != nil {
		t.Fatal(err)
	}
	harness.service.SetRemoteSessions(remoteSessions)
	saved, err := harness.service.SaveWithSecrets(EditRequest{
		Kind: EditRename, Path: "conf.d/lab.conf", Base: usedR100, Alias: "r100", NewAlias: "mirage",
	})
	if err != nil {
		t.Fatal(err)
	}

	history, err := harness.service.History()
	if err != nil {
		t.Fatal(err)
	}
	index := slices.IndexFunc(history, func(entry HistoryEntry) bool { return entry.ID == saved.TransactionID })
	if index < 0 || !slices.Contains(history[index].Paths, remoteengine.PathRelative) {
		t.Fatalf("history = %+v, want the rename with the list of remote sessions", history)
	}
	if restorable := history[index].Restorable; !slices.Contains(restorable, "conf.d/lab.conf") || slices.Contains(restorable, remoteengine.PathRelative) {
		t.Errorf("restorable files of the rename = %v", restorable)
	}
	for _, path := range []string{remoteengine.PathRelative, "./" + remoteengine.PathRelative} {
		if _, err := harness.service.Restore(RestoreRequest{TransactionID: saved.TransactionID, Path: path}); !errors.Is(err, ErrNotEditable) {
			t.Errorf("restore %s = %v, want ErrNotEditable", path, err)
		}
	}
	if engines, err := remoteSessions.Engines(); err != nil || len(engines) != 1 || engines[0].Alias != "mirage" {
		t.Errorf("remote sessions = %+v, %v, want the renamed one", engines, err)
	}
}
