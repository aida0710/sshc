package main

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"sshc/internal/httpserver"
)

// slowRemoteConnection は、VPN のルートの起動でスマートフォンの承認を待ち、そのあと遅い認証が
// 続いたときに、エンジンが SSH の接続にかける時間である。エンジンの上限（5分）には収まる。
const slowRemoteConnection = 4 * time.Minute

func TestOpeningARemoteEngineWaitsForASlowConnection(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		stateDir := t.TempDir()
		holdTestEngineLock(t, stateDir)
		writeTestHandoff(t, stateDir, backgroundTestURL)
		client := &http.Client{Timeout: connectTimeout, Transport: testHTTPTransport(func(request *http.Request) (*http.Response, error) {
			if proof := proofResponse(request); proof != nil {
				return proof, nil
			}
			if request.URL.Path != httpserver.RemoteEnginePath {
				t.Errorf("request = %s %s", request.Method, request.URL.Path)
			}
			select {
			case <-time.After(slowRemoteConnection):
				return &http.Response{
					StatusCode: http.StatusOK, Header: make(http.Header), Request: request,
					Body: io.NopCloser(strings.NewReader(`{"url":"http://127.0.0.1:1/#bootstrap=token"}`)),
				}, nil
			case <-request.Context().Done():
				return nil, request.Context().Err()
			}
		})}

		var stdout, stderr strings.Builder
		environment := commandEnvironment{stateDir: stateDir, client: client, stdout: &stdout, stderr: &stderr}
		code := runOpenRemote(context.Background(), "r100", environment, false)
		if code != 0 || stdout.String() != "http://127.0.0.1:1/#bootstrap=token\n" {
			t.Fatalf("exit = %d, stdout = %q, stderr = %q", code, stdout.String(), stderr.String())
		}
		if stderr.String() != "sshc: connecting to r100 over SSH\n" {
			t.Fatalf("stderr = %q", stderr.String())
		}
	})
}
