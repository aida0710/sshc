package httpserver

import (
	"net/http"
	"testing"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/remotesync"
)

// syncVaultIdleTimeout は、このテストで Vault に当てる自動ロックの時間。値に意味は無く、
// 時計をその6割ずつ進めて、読み取りが期限を延ばしたかどうかを見分ける。
const syncVaultIdleTimeout = 10 * time.Minute

// syncScreenReads は、同期の口のうち GET で登録したものを返す。一覧をテストに写さず、
// 登録したものを数えるので、あとから足した GET も同じ検査を受ける。
func syncScreenReads() []string {
	engine := echo.New()
	registerSyncRoutes(engine, SyncHandlers{})
	var paths []string
	for _, route := range engine.Router().Routes() {
		if route.Method == http.MethodGet {
			paths = append(paths, route.Path)
		}
	}
	return paths
}

// idleSyncInstallation は、時計を now にした、Vault のロックを解除した同期のインストールを作る。
// 自動ロックの時間と自動同期の入切の読み方は、製品の配線（internal/app/services.go）と同じにする。
func idleSyncInstallation(t *testing.T, now func() time.Time) (*echo.Echo, measuredSyncInstallation) {
	t.Helper()
	installation := newMeasuredSyncInstallationAt(t, measuredSyncSetup{bucket: &measuredSyncBucket{}, files: map[string]string{"config": "Host mirage\n"}, now: now})
	installation.secrets.SetIdleTimeout(syncVaultIdleTimeout)
	auto := remotesync.NewAuto(installation.service, remotesync.AutoInterval, func() string { return "2026-12-03T00:00:00Z" })
	auto.Enabled = func() bool {
		settings, err := installation.secrets.SyncSettings()
		return err == nil && settings.Auto
	}
	auto.Unattended = installation.secrets.Unattended
	engine := echo.New()
	registerSyncRoutes(engine, SyncHandlers{Service: installation.service, Vault: installation.secrets, Auto: auto})
	return engine, installation
}

// 同期の画面と Home は、同期の状態・次の送信の内容・履歴を自動で読み、一部は定期的に読み直す。
// それを Vault の使用に数えると、画面を開いておくだけで自動ロックが来なくなる。
func TestReadingTheSyncScreenDoesNotPostponeTheVaultAutoLock(t *testing.T) {
	states := map[string]func(t *testing.T, engine *echo.Echo, installation measuredSyncInstallation){
		"同期先を設定してまだ送っていない": func(*testing.T, *echo.Echo, measuredSyncInstallation) {},
		// 送ったあとは、次の送信の内容を前回の送信と比べる処理も走る。
		"一度送ったあと": func(t *testing.T, engine *echo.Echo, _ measuredSyncInstallation) {
			if response := sendSync(t, engine, http.MethodPost, "/api/v1/sync/push", `{"message":"Add mirage"}`); response.Code != http.StatusOK {
				t.Fatalf("push = %d: %s", response.Code, response.Body.String())
			}
		},
		// 同期先が無いあいだは、要求のたびに Vault から同期先を組み直そうとする。
		"Vaultに同期先を保存していない": func(_ *testing.T, _ *echo.Echo, installation measuredSyncInstallation) {
			installation.service.Forget()
		},
	}
	for state, prepare := range states {
		for _, path := range syncScreenReads() {
			t.Run(state+" "+path, func(t *testing.T) {
				now := time.Date(2026, 12, 3, 9, 0, 0, 0, time.UTC)
				engine, installation := idleSyncInstallation(t, func() time.Time { return now })
				prepare(t, engine, installation)

				now = now.Add(syncVaultIdleTimeout * 6 / 10)
				if response := sendSync(t, engine, http.MethodGet, path, ""); response.Code >= http.StatusInternalServerError {
					t.Fatalf("GET %s = %d: %s", path, response.Code, response.Body.String())
				}
				now = now.Add(syncVaultIdleTimeout * 6 / 10)
				if installation.secrets.Unlocked() {
					t.Errorf("GET %s を読んだだけで、最後の操作から %v を過ぎても Vault のロックが解除されたまま", path, syncVaultIdleTimeout*12/10)
				}
			})
		}
	}
}

// 読み取りを数えない直しが、ユーザーの操作まで数えなくしていないことを確かめる。
func TestChangingAutoSyncCountsAsUsingTheVault(t *testing.T) {
	now := time.Date(2026, 12, 3, 9, 0, 0, 0, time.UTC)
	engine, installation := idleSyncInstallation(t, func() time.Time { return now })

	now = now.Add(syncVaultIdleTimeout * 6 / 10)
	if response := sendSync(t, engine, http.MethodPut, "/api/v1/sync/auto", `{"enabled":false}`); response.Code != http.StatusOK {
		t.Fatalf("PUT /api/v1/sync/auto = %d: %s", response.Code, response.Body.String())
	}
	now = now.Add(syncVaultIdleTimeout * 6 / 10)
	if !installation.secrets.Unlocked() {
		t.Error("自動同期の入切を変えてから自動ロックの時間が経つ前に、Vault がロックされた")
	}
}
