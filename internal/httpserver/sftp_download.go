package httpserver

import (
	"errors"
	"fmt"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"

	"github.com/labstack/echo/v5"

	sshcSFTP "sshc/internal/sftp"
)

func (h SFTPHandlers) Download(c *echo.Context) error {
	remotePath := c.QueryParam("path")
	job, done, err := h.Transfers.StartDownloadDataPlane(c.QueryParam("jobId"), c.Param("alias"), remotePath, sshcSFTP.TransferFile)
	if err != nil {
		return sftpProblem(c, err)
	}
	defer done()
	name := path.Base(remotePath)
	if name == "." || name == "/" || name == "" {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if asksForRelayedDownload(c) {
		relay, err := h.Transfers.OpenOwnedRelay(c.Request().Context(), job.ID, c.Param("alias"), remotePath)
		if err == nil {
			defer relay.Close()
			return sendRelayedDownload(c, relay, name)
		}
		if !errors.Is(err, sshcSFTP.ErrDownloadNeedsSpool) {
			return sftpProblem(c, err)
		}
	}
	prepared, err := h.Transfers.PrepareOwnedDownload(c.Request().Context(), job.ID, c.Param("alias"), remotePath)
	if err != nil {
		return sftpProblem(c, err)
	}
	defer prepared.Close()
	etag := strconv.Quote(prepared.Revision)
	c.Response().Header().Set("ETag", etag)
	if c.QueryParam("verify") == "true" {
		if c.Request().Header.Get("If-Range") != etag {
			return sftpProblem(c, sshcSFTP.ErrConflict)
		}
		if err := h.Transfers.VerifyOwnedDownload(job.ID, prepared, etag); err != nil {
			return sftpProblem(c, err)
		}
		return c.NoContent(http.StatusNoContent)
	}
	offset, ranged, err := downloadOffset(c.Request().Header.Get("Range"), prepared.Size)
	if err != nil {
		c.Response().Header().Set("Content-Range", fmt.Sprintf("bytes */%d", prepared.Size))
		return problem(c, http.StatusRequestedRangeNotSatisfiable, "sftp_range_invalid")
	}
	// If-Range pins a resumed download to the revision that produced its
	// already-received prefix. If the path now names another revision, ignore
	// Range and send the new file from byte zero; the browser then discards its
	// old chunks before accepting this response.
	if ranged && c.Request().Header.Get("If-Range") != etag {
		offset, ranged = 0, false
	}
	download, err := h.Transfers.BeginOwnedDownload(sshcSFTP.OwnedDownloadRequest{
		JobID: job.ID, Prepared: prepared, Revision: etag, Offset: offset,
	})
	if err != nil {
		return sftpProblem(c, err)
	}
	c.Response().Header().Set("Content-Type", "application/octet-stream")
	c.Response().Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	c.Response().Header().Set("Accept-Ranges", "bytes")
	c.Response().Header().Set("Content-Length", strconv.FormatInt(prepared.Size-offset, 10))
	if ranged {
		c.Response().Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", offset, prepared.Size-1, prepared.Size))
		c.Response().WriteHeader(http.StatusPartialContent)
	}
	return sendDownloadBody(c, download)
}

// SFTPRelayQuery は、ファイルを spool へ書かずに中継してほしいと頼むクエリ。値は "true"。
// 途中からの取得をしない呼び出し側（CLI）が付ける。
const SFTPRelayQuery = "relay"

// SFTPContentRevisionTrailer は、中継した答えが、送り終えた内容の revision を伝えるトレーラー。
// 値は spool から答えるときの ETag と同じ形。中継では送り始める時点で内容のハッシュが
// 分からないので、ETag は読む前のメタデータの revision になる。
const SFTPContentRevisionTrailer = "Sshc-Content-Revision"

// asksForRelayedDownload は、ファイル全体を一度で受け取る要求が中継を頼んだかを返す。
// 途中からの取得と、受け取り済みの確認（verify）は spool の内容の revision に結びつくので、
// 中継しない。
func asksForRelayedDownload(c *echo.Context) bool {
	request := c.Request()
	return c.QueryParam(SFTPRelayQuery) == "true" && c.QueryParam("verify") != "true" &&
		request.Header.Get("Range") == "" && request.Header.Get("If-Range") == ""
}

// sendRelayedDownload は、中継の答えを書く。本文の長さは Content-Length で伝えない（トレーラーは
// chunked の答えにしか付かない）ので、本文が途中で止まったら、答えを正常に閉じずに接続ごと切る
// （cutRelayedAnswer）。本文を最後まで送ってから内容が変わったと分かった答えは、トレーラーの値を空にして閉じる。
// 受け取る側は、トレーラーの値の無い答えを保存しない。トレーラーを読めないブラウザには、最後までの受け取りの
// 報告を断って伝える（AcknowledgeDownload）。
func sendRelayedDownload(c *echo.Context, relay *sshcSFTP.RelayedDownload, name string) error {
	etag := strconv.Quote(relay.Revision)
	if err := relay.Begin(etag); err != nil {
		return sftpProblem(c, err)
	}
	header := c.Response().Header()
	header.Set("ETag", etag)
	header.Set("Trailer", SFTPContentRevisionTrailer)
	header.Set("Content-Type", "application/octet-stream")
	header.Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
	contentRevision, written, err := relay.Send(c.Request().Context(), c.Response())
	if err != nil && written == 0 {
		header.Del("Trailer")
		return sftpProblem(c, err)
	}
	if err != nil && written < relay.Size {
		cutRelayedAnswer(c)
	}
	if err != nil {
		return err
	}
	header.Set(SFTPContentRevisionTrailer, strconv.Quote(contentRevision))
	return nil
}

// cutRelayedAnswer は、書き始めた中継の答えを、正常に閉じずに接続ごと切る。長さを伝えていない答えを普通に
// 終えると、受け取る側は途中までの本文を最後まで届いたものとして読む。溜めた分は送り出してから切る。Go の
// server は、この panic をログに書かずに接続を閉じる。
func cutRelayedAnswer(c *echo.Context) {
	_ = http.NewResponseController(c.Response()).Flush()
	panic(http.ErrAbortHandler)
}

// sendDownloadBody writes the body after the headers. Once a byte has gone
// out, the status went with it, so a later error can only end the response.
func sendDownloadBody(c *echo.Context, download *sshcSFTP.PinnedDownload) error {
	written, err := download.Send(c.Request().Context(), c.Response())
	if err != nil && written == 0 {
		return sftpProblem(c, err)
	}
	return err
}

func downloadOffset(header string, size int64) (int64, bool, error) {
	if header == "" {
		return 0, false, nil
	}
	if !strings.HasPrefix(header, "bytes=") || strings.Contains(header, ",") {
		return 0, false, sshcSFTP.ErrOffsetMismatch
	}
	value := strings.TrimPrefix(header, "bytes=")
	start, end, ok := strings.Cut(value, "-")
	if !ok || start == "" || end != "" {
		return 0, false, sshcSFTP.ErrOffsetMismatch
	}
	offset, err := strconv.ParseInt(start, 10, 64)
	if err != nil || offset < 0 || offset >= size {
		return 0, false, sshcSFTP.ErrOffsetMismatch
	}
	return offset, true, nil
}

func (h SFTPHandlers) DownloadArchive(c *echo.Context) error {
	remotePath := c.QueryParam("path")
	job, done, err := h.Transfers.StartDownloadDataPlane(c.QueryParam("jobId"), c.Param("alias"), remotePath, sshcSFTP.TransferFolder)
	if err != nil {
		return sftpProblem(c, err)
	}
	defer done()
	if job.TransferredBytes != 0 {
		return sftpProblem(c, sshcSFTP.ErrOffsetMismatch)
	}
	name := path.Base(remotePath)
	if name == "." || name == "/" || name == "" {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	prepared, err := h.Transfers.PrepareOwnedArchive(c.Request().Context(), job.ID, c.Param("alias"), remotePath)
	if err != nil {
		return sftpProblem(c, err)
	}
	defer prepared.Close()
	c.Response().Header().Set("Content-Type", "application/zip")
	etag := strconv.Quote(prepared.Revision)
	c.Response().Header().Set("ETag", etag)
	download, err := h.Transfers.BeginOwnedDownload(sshcSFTP.OwnedDownloadRequest{
		JobID: job.ID, Prepared: prepared, Revision: etag,
	})
	if err != nil {
		return sftpProblem(c, err)
	}
	c.Response().Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name + ".zip"}))
	c.Response().Header().Set("Content-Length", strconv.FormatInt(prepared.Size, 10))
	return sendDownloadBody(c, download)
}

func (h SFTPHandlers) CheckpointDownload(c *echo.Context) error {
	var body sftpDownloadCheckpointRequest
	if err := decodeJSON(c, &body); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	job, err := h.Transfers.AcknowledgeDownload(c.Param("id"), body.Offset, body.Revision)
	if err != nil {
		return sftpProblem(c, err)
	}
	return c.JSON(http.StatusOK, describeTransferJob(job))
}
