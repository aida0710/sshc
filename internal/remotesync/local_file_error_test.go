package remotesync_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"sshc/internal/remotesync"
)

// requireLocalFileError は、err が want と同じファイルを、同じ理由で原因に挙げていることを確かめる。
func requireLocalFileError(t *testing.T, err error, want remotesync.LocalFileError) {
	t.Helper()
	var local *remotesync.LocalFileError
	if !errors.As(err, &local) || *local != want {
		t.Fatalf("error = %v, want %v", err, &want)
	}
}

// makeUnreadable は、~/.ssh の下の name を読めなくし、テストのあとで片付けられるように戻す。
func makeUnreadable(t *testing.T, machine installation, name string) {
	t.Helper()
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("this user can read a file without read permission")
	}
	path := filepath.Join(machine.workspace.Root(), filepath.FromSlash(name))
	if err := os.Chmod(path, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(path, 0o700) })
}

// 読めないものを無いものとして飛ばすと、ほかのマシンから削除することになる。止めて、どれかを示す。
func TestCollectNamesTheFileOrFolderItCannotRead(t *testing.T) {
	for _, unreadable := range []string{"id_pelican", "backups"} {
		t.Run(unreadable, func(t *testing.T) {
			machine := newInstallation(t, &fakeBucket{}, map[string]string{
				"config": "Host pelican\n", "id_pelican": "private key\n", "backups/old.conf": "Host old\n",
			})
			makeUnreadable(t, machine, unreadable)

			_, _, err := machine.service.Collect()
			requireLocalFileError(t, err, remotesync.LocalFileError{Path: unreadable, Reason: remotesync.ErrLocalPathUnreadable})
			_, err = machine.service.PushDraft()
			requireLocalFileError(t, err, remotesync.LocalFileError{Path: unreadable, Reason: remotesync.ErrLocalPathUnreadable})
		})
	}
}

// 読めないフォルダがあっても除外の一覧は開け、フォルダごと除外すれば残りを送れる。
func TestAnUnreadableFolderStopsNothingOnceItIsExcluded(t *testing.T) {
	machine := newInstallation(t, &fakeBucket{}, map[string]string{
		"config": "Host pelican\n", "backups/old.conf": "Host old\n",
	})
	makeUnreadable(t, machine, "backups")

	if _, err := machine.service.Exclusions(); err != nil {
		t.Fatalf("Exclusions = %v", err)
	}
	if _, err := machine.service.SaveExclusions("backups/\n"); err != nil {
		t.Fatalf("SaveExclusions = %v", err)
	}
	if _, _, err := machine.service.Collect(); err != nil {
		t.Fatalf("Collect after excluding the folder = %v", err)
	}

	// 戻す規則があると、読めないフォルダに送る対象があるかもしれない。
	if _, err := machine.service.SaveExclusions("backups/\n!backups/old.conf\n"); err != nil {
		t.Fatalf("SaveExclusions = %v", err)
	}
	_, _, err := machine.service.Collect()
	requireLocalFileError(t, err, remotesync.LocalFileError{Path: "backups", Reason: remotesync.ErrLocalPathUnreadable})
}

// 受信するファイルの場所に通常のファイルではないものがあると、どこかを示して止まり、移動すれば受信できる。
func TestPullNamesALinkOrFolderInThePlaceOfAReceivedFile(t *testing.T) {
	for name, place := range map[string]func(t *testing.T, path string){
		"symbolic link": func(t *testing.T, path string) {
			managed := filepath.Join(t.TempDir(), "config")
			if err := os.WriteFile(managed, []byte("Host dunlin\n"), 0o600); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(managed, path); err != nil {
				t.Skipf("symbolic links are not available: %v", err)
			}
		},
		"folder": func(t *testing.T, path string) {
			if err := os.Mkdir(path, 0o700); err != nil {
				t.Fatal(err)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			bucket := &fakeBucket{}
			sender := newInstallation(t, bucket, map[string]string{"config": "Host pelican\n"})
			if _, err := sender.service.PushUsing(context.Background(), keyOf(syncPassphrase), ""); err != nil {
				t.Fatal(err)
			}
			receiver := newInstallation(t, bucket, map[string]string{})
			place(t, filepath.Join(receiver.workspace.Root(), "config"))

			_, err := receiver.service.Pull(context.Background(), syncPassphrase, remotesync.ResolveNone)
			requireLocalFileError(t, err, remotesync.LocalFileError{Path: "config", Reason: remotesync.ErrLocalPathBlocked})

			receiver.remove(t, "config")
			if _, err := receiver.service.Pull(context.Background(), syncPassphrase, remotesync.ResolveNone); err != nil {
				t.Fatalf("Pull after moving it away = %v", err)
			}
		})
	}
}
