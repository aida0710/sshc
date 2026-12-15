package fontlibrary

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"sync/atomic"
	"testing"

	"sshc/internal/storage"
	"sshc/internal/testwait"
)

const familyName = "pelican-mono"

var regularContents, boldContents = bytes.Repeat([]byte("regular "), 512), bytes.Repeat([]byte("bold "), 512)

func face(path string, contents []byte, weight string) Face {
	digest := sha256.Sum256(contents)
	return Face{Path: path, Bytes: int64(len(contents)), SHA256: hex.EncodeToString(digest[:]), Weight: weight}
}

func testFamily() Family {
	return Family{Name: familyName, Label: "Pelican Mono", Use: UseTerminal, Faces: []Face{
		face("ofl/pelican/Pelican[wght].ttf", regularContents, "400"),
		face("ofl/pelican/Pelican-Bold.ttf", boldContents, "700"),
	}}
}

// newLibrary は、source が答えるフォントの Library と、その置き場所を返す。
func newLibrary(t *testing.T, source http.HandlerFunc) (*Library, string) {
	t.Helper()
	server := httptest.NewServer(source)
	t.Cleanup(server.Close)
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	library := New(Options{Workspace: workspace, Source: server.URL + "/", Families: []Family{testFamily()}, Client: server.Client()})
	t.Cleanup(library.Close)
	return library, filepath.Join(workspace.Root(), filepath.FromSlash(Directory))
}

func serveFonts(response http.ResponseWriter, request *http.Request) {
	switch request.URL.Path {
	case "/ofl/pelican/Pelican[wght].ttf":
		_, _ = response.Write(regularContents)
	case "/ofl/pelican/Pelican-Bold.ttf":
		_, _ = response.Write(boldContents)
	default:
		http.NotFound(response, request)
	}
}

func status(library *Library) Status { return library.Families()[0].Status }

func downloadAndWait(t *testing.T, library *Library) FamilyState {
	t.Helper()
	if err := library.Download(familyName); err != nil {
		t.Fatal(err)
	}
	library.mutex.Lock()
	current := library.downloads[familyName]
	library.mutex.Unlock()
	if current != nil {
		<-current.done
	}
	return library.Families()[0]
}

func filesIn(t *testing.T, directory string) int {
	t.Helper()
	entries, err := os.ReadDir(directory)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
	return len(entries)
}

func Testダウンロードを始めるまで取得元へ通信しない(t *testing.T) {
	var requests atomic.Int32
	library, _ := newLibrary(t, func(response http.ResponseWriter, request *http.Request) {
		requests.Add(1)
		serveFonts(response, request)
	})
	if got := status(library); got != StatusAbsent {
		t.Fatalf("status = %q, want %q", got, StatusAbsent)
	}
	if _, err := library.FaceContents(testFamily().Faces[0].SHA256); !errors.Is(err, ErrUnknownFace) {
		t.Fatalf("FaceContents = %v, want ErrUnknownFace", err)
	}
	if got := requests.Load(); got != 0 {
		t.Fatalf("%d requests before Download, want none", got)
	}
}

func Testダウンロードするとすべてのファイルを配れる(t *testing.T) {
	library, _ := newLibrary(t, serveFonts)
	if got := downloadAndWait(t, library); got.Status != StatusDownloaded {
		t.Fatalf("state = %+v, want downloaded", got)
	}
	for index, want := range [][]byte{regularContents, boldContents} {
		got, err := library.FaceContents(testFamily().Faces[index].SHA256)
		if err != nil || !bytes.Equal(got, want) {
			t.Fatalf("face %d = %d bytes, %v", index, len(got), err)
		}
	}
}

func Test中身が違うファイルは置かない(t *testing.T) {
	tampered := bytes.Clone(regularContents)
	tampered[0] ^= 1
	for name, contents := range map[string][]byte{
		"同じ大きさで中身が違う": tampered,
		"短い":          regularContents[:100],
		"長い":          append(bytes.Clone(regularContents), 'x'),
	} {
		t.Run(name, func(t *testing.T) {
			library, directory := newLibrary(t, func(response http.ResponseWriter, _ *http.Request) { _, _ = response.Write(contents) })
			got := downloadAndWait(t, library)
			if got.Status != StatusFailed || !errors.Is(got.Failure, ErrMismatch) {
				t.Fatalf("state = %+v, want a mismatch", got)
			}
			if count := filesIn(t, directory); count != 0 {
				t.Fatalf("%d files left behind, want none", count)
			}
		})
	}
}

func Test失敗したあとにもう一度ダウンロードすると届いていないファイルだけを取得する(t *testing.T) {
	var boldFails atomic.Bool
	var regularRequests atomic.Int32
	boldFails.Store(true)
	library, _ := newLibrary(t, func(response http.ResponseWriter, request *http.Request) {
		if request.URL.Path == "/ofl/pelican/Pelican-Bold.ttf" && boldFails.Load() {
			http.Error(response, "unavailable", http.StatusServiceUnavailable)
			return
		}
		if request.URL.Path != "/ofl/pelican/Pelican-Bold.ttf" {
			regularRequests.Add(1)
		}
		serveFonts(response, request)
	})
	if got := downloadAndWait(t, library); got.Status != StatusFailed || !errors.Is(got.Failure, ErrUnreachable) {
		t.Fatalf("state = %+v, want unreachable", got)
	}
	boldFails.Store(false)
	if got := downloadAndWait(t, library); got.Status != StatusDownloaded {
		t.Fatalf("state = %+v, want downloaded", got)
	}
	if got := regularRequests.Load(); got != 1 {
		t.Fatalf("the file that had arrived was requested %d times, want 1", got)
	}
}

func Test取得の途中で消すと取得を止めて何も残さない(t *testing.T) {
	library, directory := newLibrary(t, func(response http.ResponseWriter, request *http.Request) {
		_, _ = response.Write(regularContents[:1000])
		response.(http.Flusher).Flush()
		<-request.Context().Done()
	})
	if err := library.Download(familyName); err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return library.Families()[0].ReceivedBytes == 1000 })
	if got := status(library); got != StatusDownloading {
		t.Fatalf("status = %q, want %q", got, StatusDownloading)
	}
	if err := library.Remove(familyName); err != nil {
		t.Fatal(err)
	}
	if got := status(library); got != StatusAbsent {
		t.Fatalf("status = %q, want %q", got, StatusAbsent)
	}
	if count := filesIn(t, directory); count != 0 {
		t.Fatalf("%d files left behind, want none", count)
	}
}

func Testダウンロードしたフォントを消すと配らなくなる(t *testing.T) {
	library, directory := newLibrary(t, serveFonts)
	downloadAndWait(t, library)
	if err := library.Remove(familyName); err != nil {
		t.Fatal(err)
	}
	if got := status(library); got != StatusAbsent || filesIn(t, directory) != 0 {
		t.Fatalf("status = %q with %d files, want absent with none", got, filesIn(t, directory))
	}
}

func Test一覧に無いフォントは断る(t *testing.T) {
	library, _ := newLibrary(t, serveFonts)
	if err := library.Download("../config"); !errors.Is(err, ErrUnknownFamily) {
		t.Fatalf("Download = %v, want ErrUnknownFamily", err)
	}
	if err := library.Remove("../config"); !errors.Is(err, ErrUnknownFamily) {
		t.Fatalf("Remove = %v, want ErrUnknownFamily", err)
	}
}

func Test一覧のフォントは名前とファイルが重ならず固定値がそろっている(t *testing.T) {
	digestForm := regexp.MustCompile(`^[0-9a-f]{64}$`)
	names, digests := map[string]bool{}, map[string]bool{}
	for _, family := range Catalogue() {
		if names[family.Name] || len(family.Faces) == 0 {
			t.Errorf("%s is listed twice or has no file", family.Name)
		}
		names[family.Name] = true
		for _, face := range family.Faces {
			if digests[face.SHA256] || !digestForm.MatchString(face.SHA256) || face.Bytes <= 0 || face.Weight == "" {
				t.Errorf("%s: %+v is incomplete or repeated", family.Name, face)
			}
			digests[face.SHA256] = true
		}
	}
}
