package httpserver

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"testing/iotest"

	"github.com/labstack/echo/v5"
	sshcSFTP "sshc/internal/sftp"
)

// replacedOnOpenRemote は、開いたあとに別の大きさのファイルへ置き換わるリモート。
type replacedOnOpenRemote struct{ *httpContentRemote }

func (remote replacedOnOpenRemote) Open(candidate string) (io.ReadCloser, error) {
	file, err := remote.httpContentRemote.Open(candidate)
	remote.contents[candidate] += " and more"
	return file, err
}

// cutWhileReadRemote は、sent バイトを読ませたところで、読み込みが途切れるリモート。
type cutWhileReadRemote struct {
	*httpContentRemote
	sent int64
}

func (remote cutWhileReadRemote) Open(candidate string) (io.ReadCloser, error) {
	file, err := remote.httpContentRemote.Open(candidate)
	if err != nil {
		return nil, err
	}
	return struct {
		io.Reader
		io.Closer
	}{io.MultiReader(io.LimitReader(file, remote.sent), iotest.ErrReader(io.ErrUnexpectedEOF)), file}, nil
}

// relayDownloadServer は、remote の /work/notes.txt を取る download job を始めた sshc エンジンを
// 立て、その download の URL と spool の置き場を返す。
func relayDownloadServer(t *testing.T, remote sshcSFTP.Remote) (downloadURL, spoolRoot string) {
	t.Helper()
	spoolRoot = t.TempDir()
	manager := sshcSFTP.NewTransferManager(&sshcSFTP.Service{Open: func(context.Context, string) (sshcSFTP.Remote, error) {
		return remote, nil
	}}, spoolRoot)
	t.Cleanup(func() { _ = manager.Close() })
	job, err := manager.CreateJob(sshcSFTP.CreateTransferJob{
		ID: "transfer_relayhttp", BatchID: "batch_relayhttp", Alias: "edge", Direction: sshcSFTP.TransferDownload,
		Kind: sshcSFTP.TransferFile, Name: "notes.txt", RemotePath: "/work/notes.txt", TotalBytes: -1,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(job.ID, sshcSFTP.UpdateTransferJob{Action: sshcSFTP.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	engine := echo.New()
	registerSFTPRoutes(engine, SFTPHandlers{Transfers: manager})
	server := httptest.NewServer(engine)
	t.Cleanup(server.Close)
	return server.URL + "/api/v1/sftp/edge/download?path=/work/notes.txt&jobId=" + job.ID, spoolRoot
}

func quotedContentRevisionOf(contents string) string {
	digest := sha256.New()
	_, _ = io.WriteString(digest, contents)
	return strconv.Quote(sshcSFTP.ContentRevisionOf(digest))
}

func spooledFiles(t *testing.T, spoolRoot string) []string {
	t.Helper()
	var files []string
	directories, err := os.ReadDir(spoolRoot)
	if err != nil {
		t.Fatal(err)
	}
	for _, directory := range directories {
		entries, err := os.ReadDir(spoolRoot + "/" + directory.Name())
		if err != nil {
			continue
		}
		for _, entry := range entries {
			if strings.HasSuffix(entry.Name(), ".part") {
				files = append(files, entry.Name())
			}
		}
	}
	return files
}

func TestADownloadAskedToRelayStreamsTheFileAndNamesItsContentsInATrailer(t *testing.T) {
	const contents = "first\nneedle\n"
	remote := &httpContentRemote{contents: map[string]string{"/work/notes.txt": contents}}
	downloadURL, spoolRoot := relayDownloadServer(t, remote)

	response, err := http.Get(downloadURL + "&relay=true")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil || response.StatusCode != http.StatusOK || string(body) != contents {
		t.Fatalf("relayed download = %d, %v with body %q", response.StatusCode, err, body)
	}
	want := quotedContentRevisionOf(contents)
	if got := response.Trailer.Get(SFTPContentRevisionTrailer); got != want {
		t.Fatalf("trailer = %q, want %q", got, want)
	}
	if etag := response.Header.Get("ETag"); etag == "" || etag == want {
		t.Fatalf("ETag = %q, want the revision of the metadata read before sending", etag)
	}
	if files := spooledFiles(t, spoolRoot); len(files) != 0 {
		t.Fatalf("spool files after a relayed download = %v, want none", files)
	}
}

func TestARelayedDownloadOfAnEmptyFileStillCarriesItsTrailer(t *testing.T) {
	remote := &httpContentRemote{contents: map[string]string{"/work/notes.txt": ""}}
	downloadURL, _ := relayDownloadServer(t, remote)

	response, err := http.Get(downloadURL + "&relay=true")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil || response.StatusCode != http.StatusOK || len(body) != 0 {
		t.Fatalf("relayed download of an empty file = %d, %v with body %q", response.StatusCode, err, body)
	}
	if got, want := response.Trailer.Get(SFTPContentRevisionTrailer), quotedContentRevisionOf(""); got != want {
		t.Fatalf("trailer = %q, want %q", got, want)
	}
}

func TestADownloadThatDoesNotAskToRelayIsAnsweredFromTheSpool(t *testing.T) {
	const contents = "first\nneedle\n"
	tests := []struct {
		name        string
		query       string
		rangeHeader string
	}{
		{name: "no relay query"},
		{name: "a resumed request", query: "&relay=true", rangeHeader: "bytes=0-"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			remote := &httpContentRemote{contents: map[string]string{"/work/notes.txt": contents}}
			downloadURL, _ := relayDownloadServer(t, remote)
			request, err := http.NewRequest(http.MethodGet, downloadURL+test.query, nil)
			if err != nil {
				t.Fatal(err)
			}
			if test.rangeHeader != "" {
				request.Header.Set("Range", test.rangeHeader)
			}
			response, err := http.DefaultClient.Do(request)
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			body, err := io.ReadAll(response.Body)
			if err != nil || string(body) != contents {
				t.Fatalf("download = %d, %v with body %q", response.StatusCode, err, body)
			}
			if etag, want := response.Header.Get("ETag"), quotedContentRevisionOf(contents); etag != want {
				t.Fatalf("ETag = %q, want the content revision %q", etag, want)
			}
			if _, relayed := response.Trailer[SFTPContentRevisionTrailer]; relayed {
				t.Fatal("a spooled download announced the relay's trailer")
			}
		})
	}
}

func TestARelayedDownloadOfAFileReplacedWhileItIsSentCarriesNoTrailerValue(t *testing.T) {
	remote := replacedOnOpenRemote{&httpContentRemote{contents: map[string]string{"/work/notes.txt": "first\nneedle\n"}}}
	downloadURL, _ := relayDownloadServer(t, remote)

	response, err := http.Get(downloadURL + "&relay=true")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	_, _ = io.ReadAll(response.Body)
	if _, announced := response.Trailer[SFTPContentRevisionTrailer]; !announced {
		t.Fatal("the relayed download did not announce its trailer")
	}
	if got := response.Trailer.Get(SFTPContentRevisionTrailer); got != "" {
		t.Fatalf("trailer of a download cut short = %q, want none", got)
	}
}

// 正常に閉じた答えは、受け取る側には最後まで届いたファイルに見える。長さは先に伝えていないので、切れたことを
// 伝えられるのは、答えの終わり方だけである。
func TestARelayedDownloadThatStopsHalfwayDoesNotEndAsAWholeAnswer(t *testing.T) {
	contents := strings.Repeat("0123456789abcdef", 64<<10)
	const sent = 300 << 10
	remote := cutWhileReadRemote{&httpContentRemote{contents: map[string]string{"/work/notes.txt": contents}}, sent}
	downloadURL, _ := relayDownloadServer(t, remote)

	response, err := http.Get(downloadURL + "&relay=true")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("reading a relay that stopped after %d of %d bytes = %v, want an unexpected end", len(body), len(contents), err)
	}
	if len(body) == 0 || len(body) > sent || string(body) != contents[:len(body)] {
		t.Fatalf("received %d bytes, want the first ones of the %d sent", len(body), sent)
	}
}

func TestAReceiverThatCannotReadTheTrailerCannotCheckpointAStoppedRelayToItsEnd(t *testing.T) {
	const sent = "first\nneedle\n"
	remote := replacedOnOpenRemote{&httpContentRemote{contents: map[string]string{"/work/notes.txt": sent}}}
	downloadURL, _ := relayDownloadServer(t, remote)

	// ブラウザは本文を最後まで受け取るが、トレーラーを読めない。
	response, err := http.Get(downloadURL + "&relay=true")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if string(body) != sent {
		t.Fatalf("relayed body = %q, want every byte of %q", body, sent)
	}

	checkpointURL := strings.Split(downloadURL, "/api/v1/")[0] + "/api/v1/sftp/transfers/transfer_relayhttp/download-checkpoint"
	checkpoint := fmt.Sprintf(`{"offset":%d,"revision":%q}`, len(sent), response.Header.Get("ETag"))
	answer, err := http.Post(checkpointURL, "application/json", strings.NewReader(checkpoint))
	if err != nil {
		t.Fatal(err)
	}
	defer answer.Body.Close()
	problem, _ := io.ReadAll(answer.Body)
	if answer.StatusCode != http.StatusConflict || !strings.Contains(string(problem), `"code":"sftp_conflict"`) {
		t.Fatalf("checkpoint to the end of a stopped relay = %d: %s, want 409 sftp_conflict", answer.StatusCode, problem)
	}
}
