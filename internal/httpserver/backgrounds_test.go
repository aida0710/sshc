package httpserver

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/iotest"

	"github.com/labstack/echo/v5"

	"sshc/internal/application"
)

// raw は、JSON ではない本文をそのまま送る。画像はバイト列であって書類ではない。
func (h *testHarness) raw(t *testing.T, method, target string, body []byte) *httptest.ResponseRecorder {
	t.Helper()
	return h.stream(t, method, target, bytes.NewReader(body))
}

// streamは、bodyを読みながら送る。bodyが長さを持つ型（bytes.Readerなど）でなければ、
// 長さを宣言しない（chunkedと同じ）本文になる。
func (h *testHarness) stream(t *testing.T, method, target string, body io.Reader) *httptest.ResponseRecorder {
	t.Helper()
	request := httptest.NewRequest(method, target, body)
	request.Host = "127.0.0.1:43123"
	request.Header.Set(echo.HeaderContentType, "application/octet-stream")
	request.Header.Set("Sec-Fetch-Site", "same-origin")
	// 読み取りにも CSRF ヘッダーが要る。この API はそう決めてある。
	request.Header.Set(CSRFHeader, h.csrf)
	if method != http.MethodGet {
		request.Header.Set(echo.HeaderOrigin, "http://127.0.0.1:43123")
	}
	request.AddCookie(h.cookie)
	response := httptest.NewRecorder()
	h.echo.ServeHTTP(response, request)
	return response
}

func pngBytes(payload string) []byte {
	return append([]byte("\x89PNG\r\n\x1a\n"), []byte(payload)...)
}

// 名乗られた型ではなく、中身から決まった型を返す。
//
// 送ってきた側の Content-Type はこのバイト列について何も保証しない。`.png` と
// 名乗る HTML を image/png として返せば、それを開いたブラウザが何をするかは
// もうこちらの手を離れる。
func TestABackgroundIsServedAsWhatItsBytesSay(t *testing.T) {
	harness := newConfigHarness(t)

	created := harness.raw(t, http.MethodPost, "/api/v1/terminal/backgrounds?name=Office%20Wall", pngBytes("real"))
	if created.Code != http.StatusCreated {
		t.Fatalf("POST = %d, body %s", created.Code, created.Body.String())
	}
	var stored struct {
		Name string `json:"name"`
		Type string `json:"type"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &stored); err != nil {
		t.Fatal(err)
	}
	if stored.Name != "office-wall.png" || stored.Type != "image/png" {
		t.Fatalf("stored = %#v, want the server to have named it", stored)
	}

	served := harness.raw(t, http.MethodGet, "/api/v1/terminal/backgrounds/"+stored.Name, nil)
	if served.Code != http.StatusOK {
		t.Fatalf("GET = %d", served.Code)
	}
	if got := served.Header().Get("Content-Type"); got != "image/png" {
		t.Fatalf("Content-Type = %q, want the type its bytes say", got)
	}
	if !bytes.Equal(served.Body.Bytes(), pngBytes("real")) {
		t.Fatalf("the bytes came back changed")
	}
	// 推測させない。これが無ければ、名乗った型より先へブラウザが進む。
	if got := served.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("X-Content-Type-Options = %q", got)
	}
}

// 画像でないものは置かれない。拡張子は名乗るだけで、何も証明しない。
func TestUploadingSomethingThatIsNotAnImageIsRefused(t *testing.T) {
	harness := newConfigHarness(t)

	response := harness.raw(t, http.MethodPost, "/api/v1/terminal/backgrounds?name=evil.png",
		[]byte("<html><script>alert(1)</script></html>"))
	if response.Code != http.StatusBadRequest {
		t.Fatalf("POST = %d, want it refused", response.Code)
	}
}

// 保存済み一覧にない名前や、パストラバーサルを含む名前は読み取れない。
func TestReadingABackgroundThatWasNeverStoredIsRefused(t *testing.T) {
	harness := newConfigHarness(t)
	if created := harness.raw(t, http.MethodPost, "/api/v1/terminal/backgrounds?name=wall", pngBytes("x")); created.Code != http.StatusCreated {
		t.Fatalf("POST = %d", created.Code)
	}

	// 未保存の名前には 404 を返す。200 以外という条件では、認証エラーも通過する。
	for _, name := range []string{"nothing.png", "..%2F..%2Fconfig", "%2Eetc%2Fpasswd"} {
		response := harness.raw(t, http.MethodGet, "/api/v1/terminal/backgrounds/"+name, nil)
		if response.Code != http.StatusNotFound {
			t.Fatalf("%q gave %d, want 404: %s", name, response.Code, response.Body.String())
		}
	}
}

// 一覧は、残りをこちらが数えて返す。画面が上限を書き写さないためである。
func TestTheListSaysHowMuchRoomIsLeft(t *testing.T) {
	harness := newConfigHarness(t)
	if created := harness.raw(t, http.MethodPost, "/api/v1/terminal/backgrounds?name=wall", pngBytes("abc")); created.Code != http.StatusCreated {
		t.Fatalf("POST = %d", created.Code)
	}

	response := harness.raw(t, http.MethodGet, "/api/v1/terminal/backgrounds", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("GET = %d", response.Code)
	}
	var listed struct {
		Backgrounds []struct {
			Name  string `json:"name"`
			Bytes int    `json:"bytes"`
		} `json:"backgrounds"`
		UsedBytes      int `json:"usedBytes"`
		CapacityBytes  int `json:"capacityBytes"`
		RemainingBytes int `json:"remainingBytes"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Backgrounds) != 1 {
		t.Fatalf("listed = %#v", listed.Backgrounds)
	}
	if listed.UsedBytes != len(pngBytes("abc")) || listed.CapacityBytes != 16<<20 {
		t.Fatalf("capacity = used %d, total %d", listed.UsedBytes, listed.CapacityBytes)
	}
	if listed.RemainingBytes <= 0 || listed.RemainingBytes >= 1<<30 {
		t.Fatalf("remainingBytes = %d, want what is actually left", listed.RemainingBytes)
	}
}

// 1 枚の大きさを決めるのは背景の容量で、/api/ 共通の本文の上限ではない。
// 写真や高解像度の壁紙は 2 MiB を超えることが多い。
func TestABackgroundLargerThanTheCommonBodyLimitIsStoredWithinTheCapacity(t *testing.T) {
	harness := newConfigHarness(t)
	image := pngBytes(strings.Repeat("x", 3<<20))
	if int64(len(image)) <= MaxRequestBodyCeiling {
		t.Fatal("the image does not exceed the common body limit")
	}

	created := harness.raw(t, http.MethodPost, "/api/v1/terminal/backgrounds?name=photo", image)
	if created.Code != http.StatusCreated {
		t.Fatalf("POST = %d, body %s", created.Code, created.Body.String())
	}
}

// 容量を超える画像は、容量の不足として断られる。入口の上限を広げても、
// ユーザーが決めた容量は越えられない。
func TestABackgroundBeyondTheCapacityIsRefusedAsFull(t *testing.T) {
	harness := newConfigHarness(t)
	if response := harness.raw(t, http.MethodPut, "/api/v1/terminal/backgrounds/capacity", []byte(`{"capacityMiB":1}`)); response.Code != http.StatusOK {
		t.Fatalf("PUT capacity = %d", response.Code)
	}

	refused := harness.raw(t, http.MethodPost, "/api/v1/terminal/backgrounds?name=photo", pngBytes(strings.Repeat("x", 2<<20)))
	if refused.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("POST = %d, body %s", refused.Code, refused.Body.String())
	}
	if code := problemCode(t, refused.Body.Bytes()); code != "backgrounds_full" {
		t.Errorf("code = %q", code)
	}
}

// backgroundDirectoryEntriesは、背景の置き場所にあるものの数を返す。置き場所がまだ無ければ、
// 何も無いのと同じである。
func backgroundDirectoryEntries(t *testing.T, harness *testHarness) int {
	t.Helper()
	entries, err := os.ReadDir(filepath.Join(harness.root, filepath.FromSlash(application.BackgroundsDirectory)))
	if errors.Is(err, os.ErrNotExist) {
		return 0
	}
	if err != nil {
		t.Fatal(err)
	}
	return len(entries)
}

// 本文が途中で切れた画像は、送り方の誤りとして断る。受け取り途中の一時ファイルも残さない。
func TestAnUploadThatBreaksOffIsRefusedAndLeavesNothingBehind(t *testing.T) {
	harness := newConfigHarness(t)
	body := io.MultiReader(bytes.NewReader(pngBytes(strings.Repeat("x", 256<<10))), iotest.ErrReader(errors.New("connection reset")))

	response := harness.stream(t, http.MethodPost, "/api/v1/terminal/backgrounds?name=photo", body)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("POST = %d, body %s", response.Code, response.Body.String())
	}
	if code := problemCode(t, response.Body.Bytes()); code != "invalid_request" {
		t.Errorf("code = %q", code)
	}
	if left := backgroundDirectoryEntries(t, harness); left != 0 {
		t.Fatalf("%d entries were left in the backgrounds directory", left)
	}
}

// 長さを宣言しない本文が入口の上限を超えたら、送り方の誤りではなく大きすぎる画像として断る。
// 本物の上限（1 GiB）を超えるにはディスクへ1 GiB書くことになるので、middlewareと同じ
// http.MaxBytesReaderで、小さい上限を本文に掛けて代える。
func TestAnUploadBeyondTheRequestCeilingIsRefusedAsTooLarge(t *testing.T) {
	harness := newConfigHarness(t)
	const ceiling = 64 << 10
	body := http.MaxBytesReader(nil, io.NopCloser(bytes.NewReader(pngBytes(strings.Repeat("x", 4*ceiling)))), ceiling)

	response := harness.stream(t, http.MethodPost, "/api/v1/terminal/backgrounds?name=photo", body)
	if response.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("POST = %d, body %s", response.Code, response.Body.String())
	}
	if code := problemCode(t, response.Body.Bytes()); code != "background_too_large" {
		t.Errorf("code = %q", code)
	}
	if left := backgroundDirectoryEntries(t, harness); left != 0 {
		t.Fatalf("%d entries were left in the backgrounds directory", left)
	}
}

func TestBackgroundCapacityCanBeChanged(t *testing.T) {
	harness := newConfigHarness(t)
	response := harness.raw(t, http.MethodPut, "/api/v1/terminal/backgrounds/capacity", []byte(`{"capacityMiB":64}`))
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"capacityBytes":67108864`) {
		t.Fatalf("PUT = %d, body %s", response.Code, response.Body.String())
	}
	invalid := harness.raw(t, http.MethodPut, "/api/v1/terminal/backgrounds/capacity", []byte(`{"capacityMiB":1025}`))
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid PUT = %d", invalid.Code)
	}
}

func TestABackgroundCanBeThrownAway(t *testing.T) {
	harness := newConfigHarness(t)
	created := harness.raw(t, http.MethodPost, "/api/v1/terminal/backgrounds?name=wall", pngBytes("x"))
	if created.Code != http.StatusCreated {
		t.Fatalf("POST = %d", created.Code)
	}

	if removed := harness.raw(t, http.MethodDelete, "/api/v1/terminal/backgrounds/wall.png", nil); removed.Code != http.StatusNoContent {
		t.Fatalf("DELETE = %d", removed.Code)
	}
	if served := harness.raw(t, http.MethodGet, "/api/v1/terminal/backgrounds/wall.png", nil); served.Code != http.StatusNotFound {
		t.Fatalf("GET after delete = %d", served.Code)
	}
}

func TestABackgroundCanBeRenamedWithoutOverwritingAnother(t *testing.T) {
	harness := newConfigHarness(t)
	for _, name := range []string{"wall", "desk"} {
		created := harness.raw(t, http.MethodPost, "/api/v1/terminal/backgrounds?name="+name, pngBytes(name))
		if created.Code != http.StatusCreated {
			t.Fatalf("POST %s = %d", name, created.Code)
		}
	}

	renamed := harness.raw(t, http.MethodPatch, "/api/v1/terminal/backgrounds/wall.png", []byte(`{"name":"Night Sky.jpg"}`))
	if renamed.Code != http.StatusOK || !strings.Contains(renamed.Body.String(), `"name":"night-sky.png"`) {
		t.Fatalf("PATCH = %d, body %s", renamed.Code, renamed.Body.String())
	}
	if old := harness.raw(t, http.MethodGet, "/api/v1/terminal/backgrounds/wall.png", nil); old.Code != http.StatusNotFound {
		t.Fatalf("old GET = %d", old.Code)
	}
	collision := harness.raw(t, http.MethodPatch, "/api/v1/terminal/backgrounds/night-sky.png", []byte(`{"name":"desk"}`))
	if collision.Code != http.StatusConflict || !strings.Contains(collision.Body.String(), "background_already_exists") {
		t.Fatalf("collision = %d, body %s", collision.Code, collision.Body.String())
	}
}
