package sftp_test

import (
	"io"
	"io/fs"
	"path"
	"strings"
	"testing"

	"sshc/internal/sftp"
)

// nameLimitedRemote は、Linux の一般的なファイルシステムと同じく、255 バイトを超える名前を断るサーバーの代わりである。
type nameLimitedRemote struct{ *fakeRemote }

func refuseLongName(name string) error {
	if len(path.Base(name)) > 255 {
		return fs.ErrInvalid
	}
	return nil
}

func (remote nameLimitedRemote) Create(name string) (io.WriteCloser, error) {
	if err := refuseLongName(name); err != nil {
		return nil, err
	}
	return remote.fakeRemote.Create(name)
}

func (remote nameLimitedRemote) OpenFile(name string, flags int) (sftp.WriteSeekCloser, error) {
	if err := refuseLongName(name); err != nil {
		return nil, err
	}
	return remote.fakeRemote.OpenFile(name, flags)
}

func TestAFileWithTheLongestNameTheServerAllowsCanBeReplaced(t *testing.T) {
	name := strings.Repeat("題", 85)
	target := "/srv/" + name
	replacements := map[string]func(*testing.T, nameLimitedRemote){
		"upload": func(t *testing.T, remote nameLimitedRemote) { uploadOver(t, remote, target, "new") },
		"save": func(t *testing.T, remote nameLimitedRemote) {
			service := metadataService(remote)
			opened, err := service.ReadText(t.Context(), "edge", target)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := service.SaveText(t.Context(), "edge", target, "new", opened.Revision); err != nil {
				t.Fatal(err)
			}
		},
	}
	for operation, replace := range replacements {
		t.Run(operation, func(t *testing.T) {
			remote := nameLimitedRemote{remoteWith(map[string]node{"/srv": directory("srv"), target: file(name, "old", 0o644)})}
			replace(t, remote)
			if contents := string(remote.nodes[target].content); contents != "new" {
				t.Fatalf("contents = %q", contents)
			}
		})
	}
}
