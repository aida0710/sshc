package sftp

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

// openSSHFixtureConnection は、操作の終わりに閉じられても、次の操作のために接続を残す。
type openSSHFixtureConnection struct{ *Client }

func (openSSHFixtureConnection) Close() error { return nil }

func TestOpenSSHListingAFolderLinkFollowsItsRelativeLinksAsTheServerDoes(t *testing.T) {
	client := openOpenSSHTestClient(t)
	root := newOpenSSHFixtureDirectory(t)
	for _, directory := range []string{"app/releases/42", "app/shared", "shared"} {
		if err := os.MkdirAll(filepath.Join(root, directory), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	for name, contents := range map[string]string{"app/shared/.env": "linked", "shared/.env": "another file"} {
		if err := os.WriteFile(filepath.Join(root, name), []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	for link, target := range map[string]string{"app/current": "releases/42", "app/releases/42/.env": "../../shared/.env"} {
		if err := os.Symlink(target, filepath.Join(root, link)); err != nil {
			t.Fatal(err)
		}
	}
	service := Service{Open: func(context.Context, string) (Remote, error) { return openSSHFixtureConnection{client}, nil }}
	current := filepath.Join(root, "app/current")
	listing, err := service.ListDirectory(t.Context(), "edge", current)
	if err != nil {
		t.Fatal(err)
	}
	if len(listing.Entries) != 1 || listing.Entries[0].TargetType != LinkTargetFile || listing.Entries[0].Size != int64(len("linked")) {
		t.Fatalf("listing = %+v, want the link with the linked file's size", listing.Entries)
	}
	opened, err := service.ReadText(t.Context(), "edge", filepath.Join(current, ".env"))
	if err != nil {
		t.Fatal(err)
	}
	if opened.Contents != "linked" {
		t.Fatalf("opened %q, want the linked file", opened.Contents)
	}
}
