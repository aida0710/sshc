package sftp_test

import (
	"fmt"
	"sync/atomic"
	"testing"

	"sshc/internal/sftp"
)

// releaseTree は、current がいまのリリースのフォルダを指し、その中の .env が上のフォルダの共有のファイルを相対リンクで
// 指す木である。代わりのサーバーの Lstat は途中のリンクをたどらないので、current の下にも同じ .env を置く。
// /shared/.env は、行き先をパスの文字列の上で縮めたときに当たってしまう、別のファイルである。
func releaseTree() map[string]node {
	return map[string]node{
		"/app":                  directory("app"),
		"/app/current":          symlink("current", "releases/42"),
		"/app/current/.env":     symlink(".env", "../../shared/.env"),
		"/app/releases":         directory("releases"),
		"/app/releases/42":      directory("42"),
		"/app/releases/42/.env": symlink(".env", "../../shared/.env"),
		"/app/shared":           directory("shared"),
		"/app/shared/.env":      file(".env", "linked", 0o600),
		"/shared":               directory("shared"),
		"/shared/.env":          file(".env", "another file", 0o600),
	}
}

func TestARelativeLinkReachedThroughAFolderLinkOpensTheFileTheServerWouldOpen(t *testing.T) {
	remote := remoteWith(releaseTree())
	service := serviceFor(remote)
	entry, err := service.Stat(t.Context(), "edge", "/app/current/.env")
	if err != nil {
		t.Fatal(err)
	}
	if entry.TargetType != sftp.LinkTargetFile || entry.Size != int64(len("linked")) {
		t.Fatalf("link = %+v, want the linked file's size", entry)
	}
	opened, err := service.ReadText(t.Context(), "edge", "/app/current/.env")
	if err != nil {
		t.Fatal(err)
	}
	if opened.Contents != "linked" || opened.Entry.Path != "/app/current/.env" {
		t.Fatalf("opened %q at %s", opened.Contents, opened.Entry.Path)
	}
	if _, err := service.SaveText(t.Context(), "edge", "/app/current/.env", "saved", opened.Revision); err != nil {
		t.Fatal(err)
	}
	if linked, other := string(remote.nodes["/app/shared/.env"].content), string(remote.nodes["/shared/.env"].content); linked != "saved" || other != "another file" {
		t.Fatalf("after saving, the linked file = %q and the other file = %q", linked, other)
	}
}

type realPathCountingRemote struct {
	*fakeRemote
	realPaths atomic.Int32
}

func (remote *realPathCountingRemote) RealPath(candidate string) (string, error) {
	remote.realPaths.Add(1)
	return remote.fakeRemote.RealPath(candidate)
}

func TestListingManyRelativeLinksAsksForTheirFolderOnce(t *testing.T) {
	const links = 20
	tree := map[string]node{"/modules": directory("modules"), "/modules/.bin": directory(".bin"), "/modules/tool": directory("tool")}
	for index := range links {
		name := fmt.Sprintf("command-%d", index)
		tree["/modules/.bin/"+name] = symlink(name, "../tool/"+name)
		tree["/modules/tool/"+name] = file(name, "run", 0o755)
	}
	remote := &realPathCountingRemote{fakeRemote: remoteWith(tree)}
	listing, err := metadataService(remote).ListDirectory(t.Context(), "edge", "/modules/.bin")
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range listing.Entries {
		if entry.TargetType != sftp.LinkTargetFile {
			t.Errorf("%s leads to %q, want a file", entry.Name, entry.TargetType)
		}
	}
	if len(listing.Entries) != links || remote.realPaths.Load() != 1 {
		t.Fatalf("listed %d links with %d REALPATH requests, want %d links with 1", len(listing.Entries), remote.realPaths.Load(), links)
	}
}
