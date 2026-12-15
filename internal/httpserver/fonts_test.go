package httpserver

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"sshc/internal/api"
	"sshc/internal/fontlibrary"
	"sshc/internal/testwait"
)

// newFontHarness は、contents を本物とするフォントを1つ持ち、取得元が served を答える画面の API を返す。
func newFontHarness(t *testing.T, contents, served []byte) (*testHarness, string) {
	t.Helper()
	source := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) { _, _ = response.Write(served) }))
	t.Cleanup(source.Close)
	digest := sha256.Sum256(contents)
	face := fontlibrary.Face{Path: "Pelican.ttf", Bytes: int64(len(contents)), SHA256: hex.EncodeToString(digest[:]), Weight: "400"}
	harness := newConfigHarness(t)
	library := fontlibrary.New(fontlibrary.Options{
		Workspace: harness.workspace, Source: source.URL + "/", Client: source.Client(),
		Families: []fontlibrary.Family{{Name: "pelican-mono", Label: "Pelican Mono", Use: fontlibrary.UseTerminal, Faces: []fontlibrary.Face{face}}},
	})
	t.Cleanup(library.Close)
	registerFontRoutes(harness.echo, FontHandlers{Library: library})
	return harness, face.SHA256
}

func (h *testHarness) font(t *testing.T) api.DownloadableFont {
	t.Helper()
	response := h.raw(t, http.MethodGet, "/api/v1/fonts", nil)
	var list api.FontList
	if err := json.Unmarshal(response.Body.Bytes(), &list); err != nil || response.Code != http.StatusOK || len(list.Fonts) != 1 {
		t.Fatalf("GET = %d, %s, %v", response.Code, response.Body.String(), err)
	}
	return list.Fonts[0]
}

func Testフォントはダウンロードしたあとに長くキャッシュできるファイルとして配る(t *testing.T) {
	contents := []byte("the font itself")
	harness, digest := newFontHarness(t, contents, contents)
	if got := harness.font(t); got.Status != api.FontStatusAbsent || got.Bytes != int64(len(contents)) {
		t.Fatalf("font = %+v, want it absent with its size", got)
	}
	if got := harness.raw(t, http.MethodGet, "/api/v1/fonts/files/"+digest, nil); got.Code != http.StatusNotFound {
		t.Fatalf("GET before the download = %d, want 404", got.Code)
	}
	if got := harness.raw(t, http.MethodPost, "/api/v1/fonts/pelican-mono/download", nil); got.Code != http.StatusAccepted {
		t.Fatalf("POST = %d, %s", got.Code, got.Body.String())
	}
	testwait.Until(t, func() bool { return harness.font(t).Status == api.FontStatusDownloaded })

	file := harness.raw(t, http.MethodGet, "/api/v1/fonts/files/"+digest, nil)
	if file.Code != http.StatusOK || !bytes.Equal(file.Body.Bytes(), contents) {
		t.Fatalf("GET = %d, %d bytes", file.Code, file.Body.Len())
	}
	if got := file.Header().Get("Cache-Control"); got != fontCacheControl {
		t.Fatalf("Cache-Control = %q, want %q", got, fontCacheControl)
	}
	if got := harness.raw(t, http.MethodDelete, "/api/v1/fonts/pelican-mono", nil); got.Code != http.StatusOK {
		t.Fatalf("DELETE = %d, %s", got.Code, got.Body.String())
	}
	if got := harness.font(t).Status; got != api.FontStatusAbsent {
		t.Fatalf("status after DELETE = %q, want absent", got)
	}
}

func Test中身の違うフォントは理由を添えて失敗と答える(t *testing.T) {
	harness, _ := newFontHarness(t, []byte("the font itself"), []byte("something else."))
	harness.raw(t, http.MethodPost, "/api/v1/fonts/pelican-mono/download", nil)
	testwait.Until(t, func() bool { return harness.font(t).Status == api.FontStatusFailed })
	if got := harness.font(t).Failure; got == nil || *got != api.FontFailureMismatch {
		t.Fatalf("failure = %v, want a mismatch", got)
	}
}

func Test一覧に無いフォントのダウンロードと削除は断る(t *testing.T) {
	harness, _ := newFontHarness(t, []byte("x"), []byte("x"))
	for _, request := range [][2]string{
		{http.MethodPost, "/api/v1/fonts/unknown/download"},
		{http.MethodDelete, "/api/v1/fonts/unknown"},
	} {
		if got := harness.raw(t, request[0], request[1], nil); got.Code != http.StatusNotFound {
			t.Errorf("%s %s = %d, want 404", request[0], request[1], got.Code)
		}
	}
}
