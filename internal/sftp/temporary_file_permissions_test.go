package sftp_test

import (
	"errors"
	"io"
	"io/fs"
	"testing"

	"sshc/internal/sftp"
)

var errPathPermissionsRefused = errors.New("the server refuses permission changes by path")

// handlePermissionsRemote は、パスでの権限の変更を断り、開いているハンドルでの変更だけを受け付けるサーバーの代わりである。
type handlePermissionsRemote struct{ *fakeRemote }

func (handlePermissionsRemote) Chmod(string, fs.FileMode) error { return errPathPermissionsRefused }

func (remote handlePermissionsRemote) Create(name string) (io.WriteCloser, error) {
	created, err := remote.fakeRemote.Create(name)
	if err != nil {
		return nil, err
	}
	return createdFile{WriteCloser: created, openPermissions: &openPermissions{remote: remote.fakeRemote, name: name}}, nil
}

func (remote handlePermissionsRemote) OpenFile(name string, flags int) (sftp.WriteSeekCloser, error) {
	opened, err := remote.fakeRemote.OpenFile(name, flags)
	if err != nil {
		return nil, err
	}
	return openedFile{WriteSeekCloser: opened, openPermissions: &openPermissions{remote: remote.fakeRemote, name: name}}, nil
}

// openPermissions は、ファイルを開いている間だけ、その権限を変える。
type openPermissions struct {
	remote *fakeRemote
	name   string
	closed bool
}

func (permissions *openPermissions) Chmod(mode fs.FileMode) error {
	if permissions.closed {
		return fs.ErrClosed
	}
	return permissions.remote.Chmod(permissions.name, mode)
}

type createdFile struct {
	io.WriteCloser
	*openPermissions
}

func (file createdFile) Close() error {
	file.closed = true
	return file.WriteCloser.Close()
}

type openedFile struct {
	sftp.WriteSeekCloser
	*openPermissions
}

func (file openedFile) Close() error {
	file.closed = true
	return file.WriteSeekCloser.Close()
}

func TestOverwritingFromTheLocalPaneKeepsPermissionsWhenTheServerRefusesToChangeThemByPath(t *testing.T) {
	const target = "/srv/settings.env"
	overwrites := map[string]func(*testing.T, sftp.Remote){
		"put": func(t *testing.T, remote sftp.Remote) {
			request := sftp.RemoteTransferRequest{
				SourcePath: localSource(t, "new"), TargetAlias: "edge", TargetPath: target, Operation: sftp.RemotePut, Overwrite: true,
			}
			if err := metadataService(remote).CopyLocal(t.Context(), request, nil); err != nil {
				t.Fatal(err)
			}
		},
		"resumable put": func(t *testing.T, remote sftp.Remote) {
			service := metadataService(remote)
			manager := newTestTransferManager(t, &service)
			createFileRecoveryJob(t, manager, sftp.CreateTransferJob{
				Alias: "edge", SourceAlias: "edge", SourcePath: localSource(t, "new"), RemotePath: target,
				Operation: sftp.RemotePut, TotalBytes: 3, Overwrite: true,
			})
			awaitRecoveryStatus(t, manager, sftp.TransferCompleted)
		},
	}
	for name, overwrite := range overwrites {
		for _, mode := range []fs.FileMode{0o600, 0o644, 0o755} {
			t.Run(name+" "+mode.String(), func(t *testing.T) {
				remote := handlePermissionsRemote{fakeRemote: remoteWith(map[string]node{
					"/srv": directory("srv"), target: file("settings.env", "old", mode),
				})}
				overwrite(t, remote)
				if replaced := remote.nodes[target]; string(replaced.content) != "new" || replaced.mode.Perm() != mode {
					t.Fatalf("replaced file = %q with mode %o, want %o", replaced.content, replaced.mode.Perm(), mode)
				}
			})
		}
	}
}
