package sftp_test

import (
	"context"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"sshc/internal/sftp"
)

// localSource は、転送元にする手元のファイルを作り、そのパスを返す。権限は、置き換えるファイルのものと違う 0644 にする。
func localSource(t *testing.T, contents string) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	source := filepath.Join(home, "settings.env")
	if err := os.WriteFile(source, []byte(contents), 0o644); err != nil {
		t.Fatal(err)
	}
	return filepath.ToSlash(source)
}

func TestOverwritingAServerFileFromTheLocalPaneKeepsItsPermissions(t *testing.T) {
	for _, mode := range []fs.FileMode{0o600, 0o755} {
		t.Run(mode.String(), func(t *testing.T) {
			source := localSource(t, "new")
			remote := remoteWith(map[string]node{"/srv": directory("srv"), "/srv/settings.env": file("settings.env", "old", mode)})
			request := sftp.RemoteTransferRequest{
				SourcePath: source, TargetAlias: "edge", TargetPath: "/srv/settings.env", Operation: sftp.RemotePut, Overwrite: true,
			}
			if err := serviceFor(remote).CopyLocal(t.Context(), request, nil); err != nil {
				t.Fatal(err)
			}
			replaced := remote.nodes["/srv/settings.env"]
			if string(replaced.content) != "new" || replaced.mode.Perm() != mode {
				t.Fatalf("replaced file = %q with mode %o, want %o", replaced.content, replaced.mode.Perm(), mode)
			}
		})
	}
}

func TestOverwritingAServerLinkFromTheLocalPaneDoesNotCopyTheLinksPermissions(t *testing.T) {
	source := localSource(t, "new")
	remote := remoteWith(linkedTree())
	request := sftp.RemoteTransferRequest{
		SourcePath: source, TargetAlias: "edge", TargetPath: "/srv/notes-link", Operation: sftp.RemotePut, Overwrite: true,
	}
	if err := serviceFor(remote).CopyLocal(t.Context(), request, nil); err != nil {
		t.Fatal(err)
	}
	// 代わりのサーバーは、ファイルを 0666 で作る。リンク自身の権限は 0777 である。
	if replaced := remote.nodes["/srv/notes-link"]; replaced.mode != 0o666 {
		t.Fatalf("file that replaced the link has mode %v, want the server default", replaced.mode)
	}
}

func TestResumableOverwriteOfAServerFileKeepsItsPermissions(t *testing.T) {
	source := localSource(t, "new")
	remote := remoteWith(map[string]node{"/settings.env": file("settings.env", "old", 0o600)})
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }})
	createFileRecoveryJob(t, manager, sftp.CreateTransferJob{
		Alias: "edge", SourceAlias: "edge", SourcePath: source, RemotePath: "/settings.env",
		Operation: sftp.RemotePut, TotalBytes: 3, Overwrite: true,
	})
	awaitRecoveryStatus(t, manager, sftp.TransferCompleted)
	replaced := remote.nodes["/settings.env"]
	if string(replaced.content) != "new" || replaced.mode.Perm() != 0o600 {
		t.Fatalf("replaced file = %q with mode %o, want 600", replaced.content, replaced.mode.Perm())
	}
}

// accountRemote は、作ったファイルが接続ユーザーのものになり、所有者がファイルと一緒に動くサーバーの代わりである。
type accountRemote struct {
	*metadataRemote
	account sftp.Ownership
	// groups は、root でない接続ユーザーが、ファイルのグループにできるグループである。
	groups []uint32
}

func (remote *accountRemote) Create(candidate string) (io.WriteCloser, error) {
	created, err := remote.metadataRemote.Create(candidate)
	if err == nil {
		remote.owners[candidate] = remote.account
	}
	return created, err
}

func (remote *accountRemote) OpenFile(candidate string, flags int) (sftp.WriteSeekCloser, error) {
	opened, err := remote.metadataRemote.OpenFile(candidate, flags)
	if err == nil && flags&os.O_CREATE != 0 {
		remote.owners[candidate] = remote.account
	}
	return opened, err
}

func (remote *accountRemote) Replace(from, to string) error {
	if err := remote.metadataRemote.Replace(from, to); err != nil {
		return err
	}
	remote.owners[to] = remote.owners[from]
	delete(remote.owners, from)
	return nil
}

func (remote *accountRemote) Chown(candidate string, uid, gid uint32) error {
	isRoot := remote.account.UID == 0
	if !isRoot && (uid != remote.owners[candidate].UID || !slices.Contains(remote.groups, gid)) {
		return fs.ErrPermission
	}
	return remote.metadataRemote.Chown(candidate, uid, gid)
}

func TestSavingAServerFileKeepsTheOwnerAndGroupTheAccountMaySet(t *testing.T) {
	original := metadataFixture().owners["/srv/notes.txt"]
	for _, example := range []struct {
		name    string
		account sftp.Ownership
		groups  []uint32
		want    sftp.Ownership
	}{
		{name: "root keeps both", account: sftp.Ownership{}, want: original},
		{
			name: "a member of the group keeps the group", account: sftp.Ownership{UID: 2000, GID: 2000},
			groups: []uint32{2000, original.GID}, want: sftp.Ownership{UID: 2000, GID: original.GID},
		},
		{
			name: "any other account still saves", account: sftp.Ownership{UID: 2000, GID: 2000},
			groups: []uint32{2000}, want: sftp.Ownership{UID: 2000, GID: 2000},
		},
	} {
		t.Run(example.name, func(t *testing.T) {
			remote := &accountRemote{metadataRemote: metadataFixture(), account: example.account, groups: example.groups}
			service := metadataService(remote)
			opened, err := service.ReadText(t.Context(), "edge", "/srv/notes.txt")
			if err != nil {
				t.Fatal(err)
			}
			if _, err := service.SaveText(t.Context(), "edge", "/srv/notes.txt", "new", opened.Revision); err != nil {
				t.Fatal(err)
			}
			saved := remote.nodes["/srv/notes.txt"]
			if string(saved.content) != "new" || saved.mode.Perm() != 0o640 {
				t.Fatalf("saved file = %q with mode %o, want 640", saved.content, saved.mode.Perm())
			}
			if owner := remote.owners["/srv/notes.txt"]; owner != example.want {
				t.Fatalf("saved file belongs to %+v, want %+v", owner, example.want)
			}
		})
	}
}

func TestOverwritingAServerFileAsRootKeepsItsOwnerAndGroup(t *testing.T) {
	const target = "/srv/notes.txt"
	overwrites := map[string]func(*testing.T, *accountRemote){
		"upload": func(t *testing.T, remote *accountRemote) {
			manager := newTestTransferManager(t, &sftp.Service{Open: metadataService(remote).Open})
			upload := sftp.UploadTarget{Alias: "edge", ID: "transfer_ownership", RemotePath: target}
			started, err := manager.StartUploadPartForTest(t.Context(), upload.Alias, upload.ID, target, sftp.StartUploadOptions{Size: 3, Overwrite: true})
			if err != nil {
				t.Fatal(err)
			}
			if _, err := manager.AppendUploadPartForTest(t.Context(), sftp.UploadAppend{Target: upload, Total: 3, Contents: []byte("new")}); err != nil {
				t.Fatal(err)
			}
			if _, err := manager.CompleteUploadPartForTest(t.Context(), sftp.UploadCompletion{
				Target: upload, Total: 3, ExpectedRevision: started.ExpectedRevision, SourceFingerprint: transferFingerprint(t, []byte("new")),
			}); err != nil {
				t.Fatal(err)
			}
		},
		"put": func(t *testing.T, remote *accountRemote) {
			request := sftp.RemoteTransferRequest{
				SourcePath: localSource(t, "new"), TargetAlias: "edge", TargetPath: target, Operation: sftp.RemotePut, Overwrite: true,
			}
			if err := metadataService(remote).CopyLocal(t.Context(), request, nil); err != nil {
				t.Fatal(err)
			}
		},
		"copy": func(t *testing.T, remote *accountRemote) {
			source := remoteWith(map[string]node{"/notes.txt": file("notes.txt", "new", 0o600)})
			request := sftp.RemoteTransferRequest{
				SourceAlias: "source", SourcePath: "/notes.txt", TargetAlias: "target", TargetPath: target, Operation: sftp.RemoteCopy, Overwrite: true,
			}
			if err := twoHostService(fakeConnection{source}, remote).CopyRemote(t.Context(), request, nil); err != nil {
				t.Fatal(err)
			}
		},
		"resumable copy": func(t *testing.T, remote *accountRemote) {
			source := remoteWith(map[string]node{"/notes.txt": file("notes.txt", "new", 0o600)})
			service := twoHostService(fakeConnection{source}, remote)
			manager := newTestTransferManager(t, &service)
			createFileRecoveryJob(t, manager, sftp.CreateTransferJob{
				Alias: "target", SourceAlias: "source", SourcePath: "/notes.txt", RemotePath: target,
				Operation: sftp.RemoteCopy, TotalBytes: 3, Overwrite: true,
			})
			awaitRecoveryStatus(t, manager, sftp.TransferCompleted)
		},
	}
	for name, overwrite := range overwrites {
		t.Run(name, func(t *testing.T) {
			remote := &accountRemote{metadataRemote: metadataFixture()}
			original := remote.owners[target]
			overwrite(t, remote)
			if contents := string(remote.nodes[target].content); contents != "new" {
				t.Fatalf("overwritten file = %q", contents)
			}
			if owner := remote.owners[target]; owner != original {
				t.Fatalf("overwritten file belongs to %+v, want %+v", owner, original)
			}
		})
	}
}
