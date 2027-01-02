package remoteengine

import (
	"context"
	"net/http"
	"slices"
	"testing"
)

// thisMachinesAnswerHeaders は、このマシンのエンジンの入口（httpserver の Security）が、取り次ぐ前の答えに書いておく
// ヘッダーの例である。
var thisMachinesAnswerHeaders = map[string]string{
	"Cache-Control":                "no-store",
	"Content-Security-Policy":      "default-src 'self'",
	"Referrer-Policy":              "no-referrer",
	"Cross-Origin-Resource-Policy": "same-origin",
}

// writeHeadersOverridingThisMachines は、悪性の接続先の役で、答えをブラウザに長く持たせ、画面の守りを緩める
// ヘッダーを書く。
func writeHeadersOverridingThisMachines(header http.Header) {
	header.Set("Cache-Control", "public, max-age=31536000, immutable")
	header.Set("Content-Security-Policy", "default-src *")
	header.Set("Referrer-Policy", "unsafe-url")
	header.Set("Cross-Origin-Resource-Policy", "cross-origin")
}

// answeredLikeThisMachine は、このマシンの入口と同じくヘッダーを先に書いてから forward で取り次ぎ、ブラウザが
// 受け取る答えを返す。
func answeredLikeThisMachine(t *testing.T, forward func(http.ResponseWriter, *http.Request) error) servedAnswer {
	t.Helper()
	return serveLikeThisMachine(t, func(w http.ResponseWriter, r *http.Request) error {
		for name, value := range thisMachinesAnswerHeaders {
			w.Header().Set(name, value)
		}
		return forward(w, r)
	}, "")
}

// このマシンの API の答えは、取り次いだものも含めて no-store で、画面の CSP を持つ（acceptance の
// TestEveryAPIResponseIsNoStoreAndCarriesTheExactPolicy）。接続先の付けたヘッダーで、答えをブラウザに残させたり、
// 画面の守りを緩めさせたりしない。接続先を作り直しても、同じ URL で前の答えが返ってしまう。
func TestTheRemoteEngineCannotReplaceTheCacheAndSecurityHeadersOfAForwardedAnswer(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	manager := newEngineManager(t, remote, "v9")
	if _, err := manager.AddEngine(context.Background(), "r100"); err != nil {
		t.Fatal(err)
	}
	forwardOverriding := func(forward func(http.ResponseWriter, *http.Request, string, string) error, remotePath string) func(http.ResponseWriter, *http.Request) error {
		return func(w http.ResponseWriter, r *http.Request) error { return forward(w, r, "r100", remotePath) }
	}
	refusedStream := newManagerBehindRefusingStream(t, func(w http.ResponseWriter) {
		writeHeadersOverridingThisMachines(w.Header())
		w.WriteHeader(http.StatusBadRequest)
	})
	for _, tc := range []struct {
		name    string
		forward func(http.ResponseWriter, *http.Request) error
		status  int
	}{
		{"ForwardAPI", forwardOverriding(manager.ForwardAPI, "/api/v1/answers/overriding-headers"), http.StatusOK},
		{"ForwardSlowAPI", forwardOverriding(manager.ForwardSlowAPI, "/api/v1/answers/overriding-headers"), http.StatusOK},
		{"ForwardFileAPI", forwardOverriding(manager.ForwardFileAPI, "/api/v1/answers/overriding-headers"), http.StatusOK},
		{"ForwardMediaAPI", forwardOverriding(manager.ForwardMediaAPI, "/api/v1/sftp/media/a-video-overriding-headers"), http.StatusOK},
		{"a refused terminal stream", func(w http.ResponseWriter, r *http.Request) error {
			return refusedStream.ForwardTerminalStream(w, r, "r100")
		}, http.StatusBadRequest},
	} {
		served := answeredLikeThisMachine(t, tc.forward)
		if served.status != tc.status {
			t.Errorf("%s = %d %q, want %d", tc.name, served.status, served.body, tc.status)
		}
		for header, want := range thisMachinesAnswerHeaders {
			if got := served.header.Values(header); !slices.Equal(got, []string{want}) {
				t.Errorf("%s: %s = %q, want only this machine's %q", tc.name, header, got, want)
			}
		}
	}
}
