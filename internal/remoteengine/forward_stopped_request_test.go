package remoteengine

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// heldAnswer は、要求が中断されるまで答えない操作である。asked は要求が届くと、abandoned は中断が届くと閉じる。
type heldAnswer struct {
	asked     chan struct{}
	abandoned chan struct{}
}

func newHeldAnswer() heldAnswer {
	return heldAnswer{asked: make(chan struct{}), abandoned: make(chan struct{})}
}

func (held heldAnswer) serve(r *http.Request) {
	// 本文を読み終えるまで、net/http は接続が切れたことを見ない。本物のエンジンも、始める前に本文を読む。
	_, _ = io.Copy(io.Discard, r.Body)
	close(held.asked)
	<-r.Context().Done()
	close(held.abandoned)
}

// リモートセッションの画面で認証の確認を停止したとき、接続先のエンジンに届かないと、そのマシンで VPN ルートの起動と
// 承認を待ち続ける。
func TestStoppingAForwardedRequestStopsItAtTheRemoteEngine(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	manager := addedEngine(t, remote)
	local := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// 中断した要求の答えは誰も読まないので、ここで返るエラーは確かめない。
		_ = manager.ForwardSlowAPI(w, r, "r100", "/api/v1/answers/held")
	}))
	defer local.Close()
	ctx, stop := context.WithCancel(context.Background())
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, local.URL, strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	ended := make(chan error, 1)
	go func() {
		response, err := local.Client().Do(request)
		if err == nil {
			_ = response.Body.Close()
		}
		ended <- err
	}()
	<-remote.held.asked

	stop()

	<-remote.held.abandoned
	if err := <-ended; !errors.Is(err, context.Canceled) {
		t.Fatalf("the stopped request ended with %v, want the cancellation", err)
	}
}
