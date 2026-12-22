package application

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"sshc/internal/keys"
	"sshc/internal/storage"
)

// savedFiles は、ワークスペースのファイルの中身とディレクトリの一覧である。sshc の変更の記録（履歴・控え・
// 書き込みの記録）とロックは、取り消しても戻らない記録なので除く。
func savedFiles(t *testing.T, workspace *storage.Workspace) map[string]string {
	t.Helper()
	records := map[string]bool{"history": true, "backups": true, "journal": true, "mutation.lock": true}
	files := map[string]string{}
	err := filepath.WalkDir(workspace.Root(), func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if filepath.Dir(path) == workspace.StateDir() && records[entry.Name()] {
			if entry.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		relative, err := filepath.Rel(workspace.Root(), path)
		if err != nil {
			return err
		}
		// sshc の状態のディレクトリは、変更の記録を置くので、取り消しても残る。
		if entry.IsDir() && path != workspace.StateDir() {
			files[relative+"/"] = ""
		}
		if entry.IsDir() {
			return nil
		}
		contents, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		files[relative] = string(contents)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

func requireSameFiles(t *testing.T, after, before map[string]string) {
	t.Helper()
	if reflect.DeepEqual(after, before) {
		return
	}
	for name, contents := range before {
		if got, ok := after[name]; !ok {
			t.Errorf("%s is missing after undoing", name)
		} else if got != contents {
			t.Errorf("%s after undoing:\n%q\nwant:\n%q", name, got, contents)
		}
	}
	for name := range after {
		if _, ok := before[name]; !ok {
			t.Errorf("%s was left after undoing", name)
		}
	}
}

func TestUndoingADeletionOfHostsInTwoFilesBringsBackTheFilesAndTheirSettings(t *testing.T) {
	service, workspace := newTestService(t)
	metadata := loadMetadata(t, service)
	metadata.Hosts = []HostMetadata{
		{Identity: HostIdentity{Path: "config", Alias: "bastion"}, Tags: []string{"prod"}},
		{Identity: HostIdentity{Path: "conf.d/10-home.conf", Alias: "nas"}, Tags: []string{"home"}},
	}
	seedMetadata(t, service, metadata)
	before := savedFiles(t, workspace)

	deleted, err := service.Save(EditRequest{
		Kind:  EditDeleteHosts,
		Hosts: []HostIdentity{{Path: "config", Alias: "bastion"}, {Path: "conf.d/10-home.conf", Alias: "nas"}},
		Bases: []FileBase{
			{Path: "config", Base: readFile(t, workspace, "config")},
			{Path: "conf.d/10-home.conf", Base: readFile(t, workspace, "conf.d/10-home.conf")},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if reflect.DeepEqual(savedFiles(t, workspace), before) {
		t.Fatal("deleting the hosts changed nothing")
	}

	if _, err := service.UndoChange(deleted.TransactionID); err != nil {
		t.Fatalf("UndoChange = %v", err)
	}
	requireSameFiles(t, savedFiles(t, workspace), before)
}

func TestUndoingADeletionOfHostsBringsBackTheirStartupSnippets(t *testing.T) {
	const before = "Host edge\n\tHostName edge.example\n\nHost other\n\tHostName other.example\n"
	harness := newStartupRemovalHarness(t, before, "edge", "other")

	deleted, err := harness.service.SaveWithSecrets(EditRequest{
		Kind:  EditDeleteHosts,
		Hosts: []HostIdentity{{Path: "config", Alias: "edge"}},
		Bases: []FileBase{{Path: "config", Base: before}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if harness.hasStartup(t, "edge") {
		t.Fatal("deleting edge kept its startup snippet")
	}
	if deleted.UndoSeconds != 30 {
		t.Errorf("the deletion offers undo for %d seconds, want the default 30", deleted.UndoSeconds)
	}

	if _, err := harness.service.UndoChange(deleted.TransactionID); err != nil {
		t.Fatalf("UndoChange = %v", err)
	}
	if !harness.hasStartup(t, "edge") {
		t.Error("undoing the deletion did not bring back the startup snippet of edge")
	}
	if got := readFile(t, harness.workspace, "config"); got != before {
		t.Errorf("config after undoing = %q, want %q", got, before)
	}
}

func TestUndoingAFileDeletionBringsBackTheFileAndTheIncludeThatNamedIt(t *testing.T) {
	service, root := newFileOpsService(t)
	workspace := service.workspace
	before := savedFiles(t, workspace)

	deleted, err := service.Save(EditRequest{Kind: EditFileDelete, Path: "work/lon.conf", Base: readWorkspace(t, root, "work/lon.conf")})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(readWorkspace(t, root, "config"), "work/lon.conf") {
		t.Fatal("deleting the file kept the Include that named it")
	}

	if _, err := service.UndoChange(deleted.TransactionID); err != nil {
		t.Fatalf("UndoChange = %v", err)
	}
	requireSameFiles(t, savedFiles(t, workspace), before)
}

func TestUndoingAGroupDeletionPutsItsConnectionsKeysAndDeclarationBack(t *testing.T) {
	service, workspace := groupRenameFixture(t)
	declareGroup(t, service, "work", "work/eu", "archive")
	before := savedFiles(t, workspace)

	deleted, err := service.DeleteGroup(keyInventory(t, workspace), GroupDeleteRequest{Name: "work", Destination: "archive"})
	if err != nil {
		t.Fatal(err)
	}
	if deleted.UndoSeconds != 30 {
		t.Errorf("the deletion offers undo for %d seconds, want the default 30", deleted.UndoSeconds)
	}

	if _, err := service.UndoChange(deleted.TransactionID); err != nil {
		t.Fatalf("UndoChange = %v", err)
	}
	requireSameFiles(t, savedFiles(t, workspace), before)
	if _, ok := keyInventory(t, workspace).Find(keys.ItemID("keys/work/id_work")); !ok {
		t.Error("the key list does not see the key back in its group")
	}
}

func TestUndoingAGroupDeletionGivesTheKeyItsPassphraseBackAtTheOldPath(t *testing.T) {
	fixture := newKeyRelocationFixture(t)
	before := savedFiles(t, fixture.workspace)
	deleted, err := fixture.service.DeleteGroup(keyInventory(t, fixture.workspace), GroupDeleteRequest{Name: "work", Destination: ""})
	if err != nil {
		t.Fatal(err)
	}

	if _, err := fixture.service.UndoChange(deleted.TransactionID); err != nil {
		t.Fatalf("UndoChange = %v", err)
	}
	requireSameFiles(t, savedFiles(t, fixture.workspace), before)
	if value, ok := fixture.secrets.KeyPassphraseFor("keys/work/id_work"); !ok || value != "phrase" {
		t.Errorf("passphrase at the restored path = %q, %v", value, ok)
	}
	if _, ok := fixture.secrets.KeyPassphraseFor("keys/id_work"); ok {
		t.Error("the path the key was moved to still resolves to the passphrase")
	}
}

func TestUndoingIsRefusedAndWritesNothingOnceAFileItTouchedWasSavedAgain(t *testing.T) {
	service, root := newFileOpsService(t)
	workspace := service.workspace
	deleted, err := service.Save(EditRequest{Kind: EditFileDelete, Path: "work/lon.conf", Base: readWorkspace(t, root, "work/lon.conf")})
	if err != nil {
		t.Fatal(err)
	}
	afterDelete := readWorkspace(t, root, "config")
	if _, err := service.Save(EditRequest{Kind: EditFileRaw, Path: "config", Base: afterDelete, Raw: afterDelete + "\nHost mirage\n\tHostName 192.0.2.5\n"}); err != nil {
		t.Fatal(err)
	}
	before := savedFiles(t, workspace)

	if _, err := service.UndoChange(deleted.TransactionID); !errors.Is(err, ErrChangedAfterDeletion) {
		t.Fatalf("UndoChange after a later save = %v, want ErrChangedAfterDeletion", err)
	}
	requireSameFiles(t, savedFiles(t, workspace), before)
}

func Testグループの削除は運んだ接続先があとで変わると取り消しを断り何も書かない(t *testing.T) {
	const (
		original = "connections/work/hosts.conf"
		carried  = "connections/archive/hosts.conf"
		contents = "Host r100\n\tHostName 192.0.2.1\n"
	)
	laterChanges := map[string]func(t *testing.T, service *Service, workspace *storage.Workspace){
		"運んだ先のファイルを消した": func(t *testing.T, service *Service, _ *storage.Workspace) {
			if _, err := service.Save(EditRequest{Kind: EditFileDelete, Path: carried, Base: contents}); err != nil {
				t.Fatal(err)
			}
		},
		"元の場所に同じ名前のファイルができた": func(t *testing.T, _ *Service, workspace *storage.Workspace) {
			writeGroupFile(t, workspace, "work", "hosts.conf", "Host mirage\n\tHostName 192.0.2.2\n")
		},
	}
	for name, change := range laterChanges {
		t.Run(name, func(t *testing.T) {
			service, workspace := newTestService(t)
			declareGroup(t, service, "work", "archive")
			if path := writeGroupFile(t, workspace, "work", "hosts.conf", contents); path != original {
				t.Fatalf("the connection is in %s, want %s", path, original)
			}
			deleted, err := service.DeleteGroup(keyInventory(t, workspace), GroupDeleteRequest{Name: "work", Destination: "archive"})
			if err != nil {
				t.Fatal(err)
			}
			change(t, service, workspace)
			before := savedFiles(t, workspace)

			if _, err := service.UndoChange(deleted.TransactionID); !errors.Is(err, ErrChangedAfterDeletion) {
				t.Fatalf("UndoChange = %v, want ErrChangedAfterDeletion", err)
			}
			requireSameFiles(t, savedFiles(t, workspace), before)
		})
	}
}

func TestOnlyDeletionsCanBeUndone(t *testing.T) {
	service, workspace := newTestService(t)
	base := readFile(t, workspace, "config")
	edited, err := service.Save(EditRequest{Kind: EditFileRaw, Path: "config", Base: base, Raw: base + "\nHost mirage\n\tHostName 192.0.2.5\n"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.UndoChange(edited.TransactionID); !errors.Is(err, ErrChangeNotUndoable) {
		t.Fatalf("UndoChange of an edit = %v, want ErrChangeNotUndoable", err)
	}
	if _, err := service.UndoChange("20260805T120000.000-0a1b2c3d"); !errors.Is(err, ErrChangeNotUndoable) {
		t.Fatalf("UndoChange of a change that is not in the history = %v, want ErrChangeNotUndoable", err)
	}
}

func TestADeletionSaysHowLongItCanBeUndoneAndOtherSavesDoNot(t *testing.T) {
	service, workspace := newTestService(t)
	base := readFile(t, workspace, "config")
	edited, err := service.Save(EditRequest{Kind: EditFileRaw, Path: "config", Base: base, Raw: base + "\nHost mirage\n\tHostName 192.0.2.5\n"})
	if err != nil {
		t.Fatal(err)
	}
	if edited.UndoSeconds != 0 {
		t.Errorf("an edit offers undo for %d seconds", edited.UndoSeconds)
	}
	deleted, err := service.Save(EditRequest{
		Kind:  EditDeleteHosts,
		Hosts: []HostIdentity{{Path: "config", Alias: "mirage"}},
		Bases: []FileBase{{Path: "config", Base: readFile(t, workspace, "config")}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if deleted.UndoSeconds != 30 {
		t.Errorf("a deletion offers undo for %d seconds, want the default 30", deleted.UndoSeconds)
	}

	off := 0
	if err := setStandardTerminal(t, service, EmbeddedTerminal{UndoCloseSeconds: &off}); err != nil {
		t.Fatal(err)
	}
	again, err := service.Save(EditRequest{
		Kind:  EditDeleteHosts,
		Hosts: []HostIdentity{bastion},
		Bases: []FileBase{{Path: "config", Base: readFile(t, workspace, "config")}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if again.UndoSeconds != 0 {
		t.Errorf("with the time to undo off, a deletion offers undo for %d seconds", again.UndoSeconds)
	}
}

func TestUndoingIsRefusedOnceTheSettingsChangedAfterADeletionThatDroppedAHostsSettings(t *testing.T) {
	service, workspace := newTestService(t)
	metadata := loadMetadata(t, service)
	metadata.Hosts = []HostMetadata{{Identity: bastion, Tags: []string{"prod"}}}
	seedMetadata(t, service, metadata)
	deleted, err := service.Save(EditRequest{
		Kind:  EditDeleteHosts,
		Hosts: []HostIdentity{bastion},
		Bases: []FileBase{{Path: "config", Base: readFile(t, workspace, "config")}},
	})
	if err != nil {
		t.Fatal(err)
	}
	changeTransferSettingsElsewhere(t, service)
	before := savedFiles(t, workspace)

	if _, err := service.UndoChange(deleted.TransactionID); !errors.Is(err, ErrChangedAfterDeletion) {
		t.Fatalf("UndoChange after the settings changed = %v, want ErrChangedAfterDeletion", err)
	}
	requireSameFiles(t, savedFiles(t, workspace), before)
}

func TestUndoingADeletionThatDroppedNoSettingsKeepsSettingsChangedAfterIt(t *testing.T) {
	service, workspace := newTestService(t)
	seedMetadata(t, service, loadMetadata(t, service))
	configBefore := readFile(t, workspace, "config")
	deleted, err := service.Save(EditRequest{
		Kind:  EditDeleteHosts,
		Hosts: []HostIdentity{bastion},
		Bases: []FileBase{{Path: "config", Base: configBefore}},
	})
	if err != nil {
		t.Fatal(err)
	}
	changeTransferSettingsElsewhere(t, service)

	if _, err := service.UndoChange(deleted.TransactionID); err != nil {
		t.Fatalf("UndoChange = %v", err)
	}
	if got := readFile(t, workspace, "config"); got != configBefore {
		t.Errorf("config after undoing = %q, want %q", got, configBefore)
	}
	if transfers := loadMetadata(t, service).Presets[0].FileTransfers; transfers == nil || transfers.MaxConcurrent != 3 {
		t.Errorf("transfer settings after undoing = %#v, want the value changed after the deletion", transfers)
	}
}
