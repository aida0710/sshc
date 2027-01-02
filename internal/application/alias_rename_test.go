package application

import (
	"bytes"
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"sshc/internal/remoteengine"
	"sshc/internal/secret"
	"sshc/internal/snippets"
	"sshc/internal/storage"
)

func TestFailedAliasRenameRestoresConfigSecretsStartupAndRemoteSessions(t *testing.T) {
	const before = "Host edge\n\tHostName edge.example\n\tPort 22\n"
	for _, failedPath := range []string{secret.WorkspacePath, "sshc/snippets.json", remoteengine.PathRelative} {
		t.Run(failedPath, func(t *testing.T) {
			harness := newConnectionUpdateHarness(t, before)
			setPasswordForCurrentTarget(t, harness, "edge", "original-password")
			fileSystem := &failRenameOnceFileSystem{FileSystem: storage.OSFileSystem{}}
			workspace, err := storage.NewWorkspace(fileSystem, harness.workspace.Home())
			if err != nil {
				t.Fatal(err)
			}
			manager := storage.NewManager(workspace, time.Now, rand.Reader)
			// Reopen every participant on the same workspace: macOS resolves
			// its temporary directory symlink when the existing root is opened.
			secrets := secret.NewService(workspace, manager, time.Now)
			if err := secrets.Unlock(connectionUpdatePassphrase); err != nil {
				t.Fatal(err)
			}
			manager.Seal, manager.Unseal = secrets.SealBackup, secrets.OpenBackup
			service := NewService(workspace, manager)
			store := snippets.NewStore(workspace, snippets.Protection{
				Seal: secrets.SealDocument, Open: secrets.OpenDocument,
				WithMutation: secrets.WithStableSnapshot,
			})
			service.SetStartupSnippets(store)
			remoteSessions := remoteengine.NewStore(remoteengine.StoreOptions{Workspace: workspace, Transactions: manager, Random: rand.Reader})
			if err := remoteSessions.AddEngine(remoteengine.RunTarget{ID: "edge", Alias: "edge"}); err != nil {
				t.Fatal(err)
			}
			service.SetRemoteSessions(remoteSessions)
			library := snippets.NewService(snippets.Options{
				Repository: store, Now: time.Now, Random: rand.Reader,
				Resolve: func(alias string) (snippets.Resolution, error) {
					return snippets.Resolution{
						Target:  snippets.Target{Alias: alias, HostName: "edge.example", Port: "22"},
						Binding: "destination-of-edge.example",
					}, nil
				},
			})
			snippet, err := library.Create(snippets.Draft{Name: "Startup", Command: "echo ready"})
			if err != nil {
				t.Fatal(err)
			}
			if err := library.SetStartup("edge", snippet.ID, nil); err != nil {
				t.Fatal(err)
			}
			baselines := make(map[string][]byte)
			for _, relative := range []string{"config", secret.WorkspacePath, "sshc/snippets.json", remoteengine.PathRelative} {
				path := filepath.Join(workspace.Root(), filepath.FromSlash(relative))
				baselines[path], err = os.ReadFile(path)
				if err != nil {
					t.Fatal(err)
				}
			}
			injected := errors.New("injected alias commit failure")
			fileSystem.path, fileSystem.err = filepath.Join(workspace.Root(), filepath.FromSlash(failedPath)), injected
			service.SetVault(secrets)
			_, err = service.SaveWithSecrets(EditRequest{
				Kind: EditRename, Path: "config", Base: before, Alias: "edge", NewAlias: "renamed",
			})
			if !errors.Is(err, injected) {
				t.Fatalf("rename error = %v", err)
			}
			for path, original := range baselines {
				current, err := os.ReadFile(path)
				if err != nil || !bytes.Equal(current, original) {
					t.Errorf("failed rename changed %s: %v", filepath.Base(path), err)
				}
			}
			if got := passwordForCurrentTarget(t, service, secrets, "edge"); got != "original-password" {
				t.Fatal("failed rename published the new vault in memory")
			}
			if _, err := library.PrepareStartup("edge"); err != nil {
				t.Fatalf("failed rename lost startup binding: %v", err)
			}
			pending, err := manager.Pending()
			if err != nil || len(pending) != 0 {
				t.Fatalf("rollback left pending transactions: %v, %v", pending, err)
			}
		})
	}
}

// 起動時コマンドの移し先を配線し忘れた構成で、Vault を開いたまま改名すると、起動時
// コマンドが旧 alias に残る。黙って成功させず、設定も Vault も書かずに断る。
func TestUnlockedAliasRenameWithoutAStartupRenamerIsRefusedWithoutWriting(t *testing.T) {
	const before = "Host edge\n\tHostName edge.example\n\tPort 22\n"
	harness := newConnectionUpdateHarness(t, before)
	setPasswordForCurrentTarget(t, harness, "edge", "original-password")

	_, err := harness.service.SaveWithSecrets(EditRequest{
		Kind: EditRename, Path: "config", Base: before, Alias: "edge", NewAlias: "renamed",
	})
	if !errors.Is(err, ErrStartupSnippetsMissing) {
		t.Fatalf("rename without a startup renamer = %v, want ErrStartupSnippetsMissing", err)
	}
	contents, err := os.ReadFile(filepath.Join(harness.workspace.Root(), "config"))
	if err != nil || string(contents) != before {
		t.Fatalf("refused rename changed the config: %q, %v", contents, err)
	}
	if got := passwordForCurrentTarget(t, harness.service, harness.secrets, "edge"); got != "original-password" {
		t.Fatal("refused rename moved the saved password")
	}
}
