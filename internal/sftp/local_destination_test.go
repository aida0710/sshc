package sftp_test

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/sftp"
)

// 受け取っているあいだに、受け取り先の中のフォルダが外を指すリンクに替わっても、外へは書かない。
func TestReceivingAFolderNeverWritesOutsideTheChosenDestination(t *testing.T) {
	home := t.TempDir()
	outside, shared := filepath.Join(home, "outside"), filepath.Join(home, "shared")
	for name, linkTarget := range map[string]string{
		"相対のリンク": filepath.Join("..", "..", "outside"),
		"絶対のリンク": outside,
	} {
		t.Run(name, func(t *testing.T) {
			for _, directory := range []string{outside, shared} {
				if err := os.RemoveAll(directory); err != nil {
					t.Fatal(err)
				}
				if err := os.Mkdir(directory, 0o700); err != nil {
					t.Fatal(err)
				}
			}
			received := filepath.Join(shared, "site", "assets")
			remote := remoteWith(map[string]node{
				"/site":                 {name: "site", mode: fs.ModeDir | 0o755},
				"/site/assets":          {name: "assets", mode: fs.ModeDir | 0o755},
				"/site/assets/logo.svg": {name: "logo.svg", mode: 0o644, content: []byte("<svg/>")},
			})
			remote.openHook = func(string) {
				if err := os.Remove(received); err != nil {
					t.Fatal(err)
				}
				if err := os.Symlink(linkTarget, received); err != nil {
					t.Skipf("symlinks are unavailable: %v", err)
				}
			}
			service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }}

			err := service.CopyLocal(context.Background(), sftp.RemoteTransferRequest{
				SourceAlias: "pelican", SourcePath: "/site", TargetAlias: "pelican",
				TargetPath: filepath.Join(shared, "site"), Operation: sftp.RemoteGet,
			}, nil)

			if err == nil {
				t.Error("受け取り先の外へ向かう転送が、成功として終わった")
			}
			entries, readErr := os.ReadDir(outside)
			if readErr != nil || len(entries) != 0 {
				t.Errorf("受け取り先の外に書かれた: %v, %v", entries, readErr)
			}
		})
	}
}
