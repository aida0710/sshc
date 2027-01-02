package httpserver

import (
	"net/http"

	"github.com/labstack/echo/v5"

	"sshc/internal/storagefailure"
)

// storageRefusals は、OS が ~/.ssh/sshc の読み書きを断ったときの応答である。code の前には、何を
// 保存しようとしていたか（vault、browser_registration、recovery）を付ける。
var storageRefusals = map[storagefailure.Reason]problemReply{
	storagefailure.PermissionDenied: {
		status: http.StatusInternalServerError, code: "storage_permission_denied",
		detail: "the operating system denied access to the directory sshc saves in",
	},
	storagefailure.Full: {
		status: http.StatusInsufficientStorage, code: "storage_full",
		detail: "the disk sshc saves to does not have enough free space",
	},
	storagefailure.ReadOnly: {
		status: http.StatusInternalServerError, code: "storage_read_only",
		detail: "the directory sshc saves in is read-only",
	},
	storagefailure.IOFailed: {
		status: http.StatusInternalServerError, code: "storage_io_failed",
		detail: "the operating system reported an input/output failure while sshc was saving",
	},
}

// storageAnswer は、保存できなかったものの呼び名（code の前に付ける語）と、OS が断った理由が分からないときの
// 応答である。
type storageAnswer struct {
	subject   string
	otherwise problemReply
}

var (
	vaultStorageAnswer = storageAnswer{
		subject: "vault",
		otherwise: problemReply{
			status: http.StatusInternalServerError, code: "vault_write_failed",
			detail: "the encrypted vault could not be saved",
		},
	}
	recoveryStorageAnswer = storageAnswer{
		subject:   "recovery",
		otherwise: problemReply{status: http.StatusInternalServerError, code: "internal_error"},
	}
	registrationStorageAnswer = storageAnswer{
		subject:   "browser_registration",
		otherwise: problemReply{status: http.StatusInternalServerError, code: "browser_registration_failed"},
	}
)

// replyTo は、保存できなかった err への応答を選ぶ。
func (answer storageAnswer) replyTo(err error) problemReply {
	reply, known := storageRefusals[storagefailure.ReasonOf(err)]
	if !known {
		return answer.otherwise
	}
	reply.code = answer.subject + "_" + reply.code
	return reply
}

// registrationProblem は、ブラウザの登録を読み書きできなかった err に答える。
func registrationProblem(c *echo.Context, err error) error {
	return unexpectedReply(c, registrationStorageAnswer.replyTo(err), err)
}
