package sftp_test

import (
	"errors"
	"testing"

	"sshc/internal/sftp"
)

// linkedReleaseTree は、/app/current が今のリリースのフォルダを指す木である。代わりのサーバーの Lstat は途中のリンクを
// たどらないので、/app/current/sub を別に置く。その中身は、実際のパスの下にだけある。
func linkedReleaseTree() map[string]node {
	return map[string]node{
		"/app":                       directory("app"),
		"/app/current":               symlink("current", "releases/42"),
		"/app/current/sub":           directory("sub"),
		"/app/releases":              directory("releases"),
		"/app/releases/42":           directory("42"),
		"/app/releases/42/notes.txt": contentFixtureFile("notes.txt", "first\nneedle"),
		"/app/releases/42/sub":       directory("sub"),
		"/app/releases/42/sub/b.txt": contentFixtureFile("b.txt", "needle"),
		"/app/releases/42/shared":    symlink("shared", "/outside"),
		"/outside":                   directory("outside"),
		"/outside/secret.txt":        contentFixtureFile("secret.txt", "needle"),
	}
}

func searchLinkedRelease(t *testing.T, service sftp.Service, folder string) (sftp.SearchResult, error) {
	t.Helper()
	return service.Search(t.Context(), sftp.SearchOptions{Alias: "edge", Path: folder, Query: "needle", Mode: sftp.SearchContent})
}

func TestContentSearchInAFolderOpenedThroughALinkFindsItsFilesAtTheirRealPaths(t *testing.T) {
	for _, scenario := range []struct {
		folder  string
		matches []string
	}{
		{"/app/current", []string{"/app/releases/42/notes.txt", "/app/releases/42/sub/b.txt"}},
		{"/app/current/sub", []string{"/app/releases/42/sub/b.txt"}},
	} {
		t.Run(scenario.folder, func(t *testing.T) {
			service := contentService(contentRemote(linkedReleaseTree()))
			found, err := searchLinkedRelease(t, service, scenario.folder)
			if err != nil {
				t.Fatal(err)
			}
			if found.Path != scenario.folder || len(found.Matches) != len(scenario.matches) {
				t.Fatalf("search = %+v", found)
			}
			for index, match := range found.Matches {
				if match.Entry.Path != scenario.matches[index] {
					t.Errorf("match %d = %s, want %s", index, match.Entry.Path, scenario.matches[index])
				}
				opened, err := service.ReadTextWithRevision(t.Context(), sftp.TextReadOptions{Alias: "edge", Path: match.Entry.Path, ExpectedRevision: match.Entry.Revision})
				if err != nil || opened.Entry.Path != match.Entry.Path {
					t.Errorf("opening %s = %+v, %v", match.Entry.Path, opened, err)
				}
			}
		})
	}
}

// replacedFolderRemote は、リンク先のパスを答えた直後に、そのフォルダを別の場所へのリンクに置き換える。
type replacedFolderRemote struct{ *contentReadRemote }

func (remote *replacedFolderRemote) RealPath(candidate string) (string, error) {
	resolved, err := remote.contentReadRemote.RealPath(candidate)
	remote.nodes[resolved] = symlink("42", "/outside")
	return resolved, err
}

func TestContentSearchRefusesALinkedFolderReplacedByAnotherLink(t *testing.T) {
	remote := &replacedFolderRemote{contentRemote(linkedReleaseTree())}
	found, err := searchLinkedRelease(t, metadataService(remote), "/app/current")
	if !errors.Is(err, sftp.ErrUnsupportedEntry) || len(found.Matches) != 0 || remote.readBytes != 0 {
		t.Fatalf("replaced folder = %+v, %v; read %d bytes", found, err, remote.readBytes)
	}
}
