package remoteengine

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// cutAnswerStart は、途中で切れる答えの、届く分である。
var cutAnswerStart = strings.Repeat("0123456789abcdef", 1<<10)

// answerCutHalfway は、答えの途中で切れた接続先の役で、cutAnswerStart を送ったところで接続を切る。長さは伝えて
// いない。
func answerCutHalfway(w http.ResponseWriter, contentType string) {
	w.Header().Set("Content-Type", contentType)
	_, _ = io.WriteString(w, cutAnswerStart)
	_ = http.NewResponseController(w).Flush()
	panic(http.ErrAbortHandler)
}

// 接続先から途中で切れた答えを、このマシンが正常に閉じて渡すと、画面は最後まで届いた答えとして読む。
// ダウンロードなら、途中までのファイルを完成したものとして保存する。
func TestAnAnswerCutHalfwayAtTheRemoteEngineReachesTheBrowserCutToo(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	manager := addedEngine(t, remote)
	for _, tc := range []struct {
		name       string
		forward    func(http.ResponseWriter, *http.Request, string, string) error
		remotePath string
	}{
		{"ForwardAPI", manager.ForwardAPI, "/api/v1/answers/cut-halfway"},
		{"ForwardSlowAPI", manager.ForwardSlowAPI, "/api/v1/answers/cut-halfway"},
		{"ForwardFileAPI", manager.ForwardFileAPI, "/api/v1/answers/cut-halfway"},
		{"ForwardMediaAPI", manager.ForwardMediaAPI, "/api/v1/sftp/media/a-video-cut-halfway"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			local := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if err := tc.forward(w, r, "r100", tc.remotePath); err != nil {
					t.Errorf("forward = %v", err)
				}
			}))
			defer local.Close()
			response, err := local.Client().Get(local.URL)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = response.Body.Close() }()
			body, err := io.ReadAll(response.Body)
			if !errors.Is(err, io.ErrUnexpectedEOF) {
				t.Fatalf("reading the forwarded answer = %d bytes, %v, want an unexpected end", len(body), err)
			}
			if string(body) != cutAnswerStart {
				t.Fatalf("the browser received %d bytes, want the %d sent before the cut", len(body), len(cutAnswerStart))
			}
		})
	}
}
