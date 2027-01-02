package httpserver

import (
	"errors"
	"io/fs"
	"net/http"

	"github.com/labstack/echo/v5"

	sshcSFTP "sshc/internal/sftp"
	"sshc/internal/validate"
	"sshc/internal/vpnrefusal"
)

func sftpProblem(c *echo.Context, err error) error {
	if sshcSFTP.ConnectionLost(err) || errors.Is(err, sshcSFTP.ErrNoOpenConnection) {
		return problem(c, http.StatusBadGateway, "sftp_connection_lost")
	}
	// ホスト鍵で接続しなかったときは、ターミナルと同じ語で返す。画面は同じ文で理由と対処を言う。
	if code, ok := hostKeyProblem(err); ok {
		return problem(c, http.StatusBadGateway, code)
	}
	switch {
	case errors.Is(err, sshcSFTP.ErrAmbiguousTransfer):
		return problem(c, http.StatusConflict, sshcSFTP.RemoteReconciliationProblem)
	case errors.Is(err, sshcSFTP.ErrUnsupportedOperation):
		return problem(c, http.StatusNotImplemented, "sftp_unsupported_operation")
	case errors.Is(err, sshcSFTP.ErrMetadataUnavailable):
		return problem(c, http.StatusNotImplemented, "sftp_metadata_unavailable")
	case errors.Is(err, sshcSFTP.ErrOwnershipUnavailable):
		return problem(c, http.StatusNotImplemented, "sftp_ownership_unavailable")
	case errors.Is(err, sshcSFTP.ErrInvalidSpace):
		return problem(c, http.StatusBadGateway, "sftp_invalid_space")
	// A spool error wraps the engine's own file error. It comes before the
	// fs errors below, which describe the remote side.
	case errors.Is(err, sshcSFTP.ErrSpoolUnavailable):
		return unexpectedReply(c, problemReply{status: http.StatusServiceUnavailable, code: "sftp_spool_unavailable"}, err)
	case errors.Is(err, sshcSFTP.ErrSpoolFull):
		return problem(c, http.StatusInsufficientStorage, "sftp_spool_full")
	case errors.Is(err, validate.ErrUnsafeAlias):
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	case errors.Is(err, fs.ErrNotExist), errors.Is(err, sshcSFTP.ErrLinkLoop):
		return problem(c, http.StatusNotFound, "sftp_not_found")
	// The engine's own refusals come before the server's, which they also match.
	case errors.Is(err, sshcSFTP.ErrLocalPrivacyProtection):
		return problem(c, http.StatusForbidden, "sftp_local_privacy_protection")
	case errors.Is(err, sshcSFTP.ErrLocalPermissionDenied):
		return problem(c, http.StatusForbidden, "sftp_local_permission_denied")
	case errors.Is(err, fs.ErrPermission):
		return problem(c, http.StatusForbidden, "sftp_permission_denied")
	case errors.Is(err, sshcSFTP.ErrTransferNotFound):
		return problem(c, http.StatusNotFound, "sftp_transfer_not_found")
	case errors.Is(err, fs.ErrInvalid), errors.Is(err, sshcSFTP.ErrInvalidAlias), errors.Is(err, sshcSFTP.ErrInvalidPath), errors.Is(err, sshcSFTP.ErrRootOperation), errors.Is(err, sshcSFTP.ErrRevisionRequired), errors.Is(err, sshcSFTP.ErrInvalidTransfer), errors.Is(err, sshcSFTP.ErrInvalidQuery):
		return problem(c, http.StatusBadRequest, "invalid_request")
	case errors.Is(err, sshcSFTP.ErrConflict), errors.Is(err, sshcSFTP.ErrOffsetMismatch), errors.Is(err, sshcSFTP.ErrUploadIncomplete):
		return problem(c, http.StatusConflict, "sftp_conflict")
	case errors.Is(err, sshcSFTP.ErrTransferState):
		return problem(c, http.StatusConflict, "sftp_transfer_state")
	case errors.Is(err, sshcSFTP.ErrTransferLimit):
		return problem(c, http.StatusConflict, "sftp_transfer_limit")
	case errors.Is(err, sshcSFTP.ErrAlreadyExists):
		return problem(c, http.StatusConflict, "sftp_exists")
	case errors.Is(err, sshcSFTP.ErrTextTooLarge):
		return problem(c, http.StatusRequestEntityTooLarge, "sftp_text_too_large")
	case errors.Is(err, sshcSFTP.ErrTransferTooLarge):
		return problem(c, http.StatusRequestEntityTooLarge, "sftp_transfer_too_large")
	case errors.Is(err, sshcSFTP.ErrPreviewTooLarge):
		return problem(c, http.StatusRequestEntityTooLarge, "sftp_preview_too_large")
	case errors.Is(err, sshcSFTP.ErrPreviewType):
		return problem(c, http.StatusUnsupportedMediaType, "sftp_preview_type")
	case errors.Is(err, sshcSFTP.ErrNotUTF8):
		return problem(c, http.StatusUnprocessableEntity, "sftp_not_utf8")
	case errors.Is(err, sshcSFTP.ErrNotRegularFile), errors.Is(err, sshcSFTP.ErrNotDirectory), errors.Is(err, sshcSFTP.ErrNotSymlink):
		return problem(c, http.StatusUnprocessableEntity, "sftp_wrong_type")
	case errors.Is(err, sshcSFTP.ErrPathThroughLink):
		return problem(c, http.StatusUnprocessableEntity, "sftp_path_through_link")
	case errors.Is(err, sshcSFTP.ErrUnsupportedEntry):
		return problem(c, http.StatusUnprocessableEntity, "sftp_unsupported_entry")
	case errors.Is(err, sshcSFTP.ErrCompareLimit):
		return problem(c, http.StatusRequestEntityTooLarge, "sftp_compare_limit")
	case errors.Is(err, sshcSFTP.ErrTraversalLimit):
		return problem(c, http.StatusRequestEntityTooLarge, "sftp_traversal_limit")
	}
	// VPN のルートを用意できなかった理由は、VPN の語のまま返す。画面は VPN 画面と
	// 同じ言い方で見せる。
	if refusal, known := vpnrefusal.Of(err); known {
		return problemWith(c, http.StatusBadGateway, problemPayload{
			Code: refusal.Code, Field: refusal.Field, Reason: refusal.Reason, Limit: refusal.Limit,
		})
	}
	return problem(c, http.StatusBadGateway, "sftp_failed")
}
