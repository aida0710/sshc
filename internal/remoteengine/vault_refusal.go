package remoteengine

import (
	"context"
	"net/http"
)

const (
	// remoteVaultLocked は、接続先のエンジンが、Vault のロックを解いていないとして断ったことを表す語である。
	remoteVaultLocked = "remote_engine_vault_locked"
	// remoteVaultMissing は、断った接続先のエンジンに、Vault がまだ無いことを表す語である。画面は、パスワードを
	// 尋ねずに、接続先の Vault の画面で作るよう案内する。
	remoteVaultMissing = "remote_engine_vault_missing"
)

// refusalOf は、接続先の答えが画面へ断りとして返すものなら、その語を返す（remoteRefusal）。そうでなければ空を
// 返し、本文は読まずに残す。Vault の断りは、Vault がまだ無いのかを尋ねて分ける（vaultRefusal）。
func (m *Manager) refusalOf(ctx context.Context, engine *remoteEngine, response *http.Response) string {
	code := remoteRefusal(response)
	if code != remoteVaultLocked {
		return code
	}
	return m.vaultRefusal(ctx, engine)
}

// vaultRefusal は、Vault の断りを、ロックしているのか、まだ無いのかで分ける。接続先のエンジンは、ロックを
// 解いていない要求を入口（httpserver の Security）でまとめて断るので、Vault が無いときも同じ vault_locked で
// 断る。状態は接続先の sshc status と同じ問い合わせで尋ね、尋ねるのは断られたときだけにする。尋ねても
// 分からなければ（届かない、答えが読めない、answerLimit を過ぎた）、ロックしているとして返す。
func (m *Manager) vaultRefusal(ctx context.Context, engine *remoteEngine) string {
	// 取り次ぎの答えを待つ上限は、ファイルの中身では長い（slowAnswerLimit）。状態の答えはすぐ返るので、
	// 短いほうの上限で打ち切る。
	ctx, stopAsking := context.WithTimeout(ctx, m.answerLimit)
	defer stopAsking()
	status, err := engine.status(ctx)
	if err != nil || status.Vault {
		return remoteVaultLocked
	}
	return remoteVaultMissing
}
