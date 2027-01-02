package httpserver

import (
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"syscall"
	"testing"

	"github.com/labstack/echo/v5"

	"sshc/internal/application"
)

// 空き容量や権限のように、直せばもう一度片付けられる失敗は、内部の失敗と別の code にする。画面は内部の失敗のときだけ、
// 元に戻せない破棄を勧める。
func TestARecoveryTheOperatingSystemRefusedIsToldApartFromAnInternalFailure(t *testing.T) {
	for name, test := range map[string]struct {
		err    error
		status int
		code   string
	}{
		"access denied": {err: fmt.Errorf("write the file: %w", fs.ErrPermission), status: http.StatusInternalServerError, code: "recovery_storage_permission_denied"},
		"read-only":     {err: fmt.Errorf("write the file: %w", syscall.EROFS), status: http.StatusInternalServerError, code: "recovery_storage_read_only"},
		"the vault cannot be read": {
			err:    fmt.Errorf("%w: %w", application.ErrStoredVaultUnopenable, fs.ErrPermission),
			status: http.StatusInternalServerError, code: "recovery_storage_permission_denied",
		},
		"the vault is damaged": {err: fmt.Errorf("%w: damaged", application.ErrStoredVaultUnopenable), status: http.StatusConflict, code: "recovery_vault_unopenable"},
		"anything else":        {err: errors.New("the backup is missing"), status: http.StatusInternalServerError, code: "internal_error"},
	} {
		recorder := httptest.NewRecorder()
		context := echo.New().NewContext(httptest.NewRequest(http.MethodPost, "/api/v1/history/recover", nil), recorder)
		if err := recoveryProblem(context, test.err); err != nil {
			t.Fatal(err)
		}
		if code := problemCode(t, recorder.Body.Bytes()); recorder.Code != test.status || code != test.code {
			t.Errorf("%s: %d %q, want %d %q", name, recorder.Code, code, test.status, test.code)
		}
	}
}
