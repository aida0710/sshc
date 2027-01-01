package httpserver

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/remotesync"
	"sshc/internal/session"
)

// 自動同期がオフだと、次の巡回が表示を直す機会が無い。止まった理由は、それを解消した操作の応答で消す。

// switchedOffAuto は、自動同期がオフのマシンの Auto を返す。［今すぐ同期］はオフでも動く。
func switchedOffAuto(service *remotesync.Service, syncKey string) *remotesync.Auto {
	auto := remotesync.NewAuto(service, time.Minute, func() string { return "2026-08-31T00:00:00Z" })
	auto.Key = func() (string, bool) { return syncKey, true }
	return auto
}

func TestForcePushLeavesNoStopItResolved(t *testing.T) {
	bucket := &measuredSyncBucket{}
	sender := newMeasuredSyncInstallation(t, bucket, map[string]string{"config": "Host dunlin\n"})
	other := newMeasuredSyncInstallation(t, bucket, map[string]string{"config": "Host mirage\n"})
	if _, err := other.service.PushUsing(context.Background(), keyOf(measuredSyncKey), ""); err != nil {
		t.Fatal(err)
	}
	if err := sender.service.SetDirection(remotesync.DirectionPush, func() error { return nil }); err != nil {
		t.Fatal(err)
	}
	auto := switchedOffAuto(sender.service, measuredSyncKey)
	if view := auto.Now(context.Background()); view.Phase != remotesync.AutoBlocked {
		t.Fatalf("view before the force push = %+v, want blocked", view)
	}

	engine, credentials := forcePushEngine(t, SyncHandlers{Service: sender.service, Vault: sender.secrets, Auto: auto})
	token := issueToken(t, engine, credentials, session.ActionSyncForcePush, remotesync.ForcePushTarget)
	forced := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/sync/force-push",
		[]byte(`{"message":"Replace remote workspace"}`), token)
	if forced.Code != http.StatusOK {
		t.Fatalf("force push = %d: %s", forced.Code, forced.Body.String())
	}

	var pushed api.PushResponse
	if err := json.Unmarshal(forced.Body.Bytes(), &pushed); err != nil {
		t.Fatal(err)
	}
	if pushed.Status.Auto.Phase != api.AutoSyncPhase(remotesync.AutoIdle) || pushed.Status.Auto.Detail != nil {
		t.Errorf("auto after the force push = %+v, want idle without a reason", pushed.Status.Auto)
	}
}

func TestPushLeavesNoFailureItResolved(t *testing.T) {
	installation := newMeasuredSyncInstallation(t, &measuredSyncBucket{}, map[string]string{
		"config": "Host dunlin\n", remotesync.IgnorePath: "broken[\n",
	})
	auto := switchedOffAuto(installation.service, measuredSyncKey)
	if view := auto.Now(context.Background()); view.Phase != remotesync.AutoFailed {
		t.Fatalf("view before the push = %+v, want failed", view)
	}
	if _, err := installation.service.SaveExclusions("*.tmp\n"); err != nil {
		t.Fatal(err)
	}

	engine := echo.New()
	registerSyncRoutes(engine, SyncHandlers{Service: installation.service, Vault: installation.secrets, Auto: auto})
	recorder := sendSync(t, engine, http.MethodPost, "/api/v1/sync/push", `{"message":"Send the repaired rules"}`)
	if recorder.Code != http.StatusOK {
		t.Fatalf("push = %d: %s", recorder.Code, recorder.Body.String())
	}

	var pushed api.PushResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &pushed); err != nil {
		t.Fatal(err)
	}
	if pushed.Status.Auto.Phase != api.AutoSyncPhase(remotesync.AutoIdle) || pushed.Status.Auto.Detail != nil {
		t.Errorf("auto after the push = %+v, want idle without a reason", pushed.Status.Auto)
	}
}

func TestANewKeyLeavesNoFailureOfThePreviousKey(t *testing.T) {
	bucket := &measuredSyncBucket{}
	other := newMeasuredSyncInstallation(t, bucket, map[string]string{"config": "Host mirage\n"})
	if _, err := other.service.PushUsing(context.Background(), keyOf(measuredSyncKey), ""); err != nil {
		t.Fatal(err)
	}
	receiver := newMeasuredSyncInstallation(t, bucket, map[string]string{})
	const keyOfAnotherTarget = "ZX98-YW76-VU54-TS32-RQ10-PO98"
	auto := switchedOffAuto(receiver.service, keyOfAnotherTarget)
	if view := auto.Now(context.Background()); view.Phase != remotesync.AutoFailed {
		t.Fatalf("view with the wrong key = %+v, want failed", view)
	}

	engine := echo.New()
	registerSyncRoutes(engine, SyncHandlers{Service: receiver.service, Vault: receiver.secrets, Auto: auto})
	replaced := sendSync(t, engine, http.MethodPut, "/api/v1/sync/key",
		`{"key":"AB98-CD76-EF54-GH32-JK10-MN98","confirmHistoryLoss":true}`)
	if replaced.Code != http.StatusOK {
		t.Fatalf("PUT /key = %d: %s", replaced.Code, replaced.Body.String())
	}

	recorder := sendSync(t, engine, http.MethodGet, "/api/v1/sync", "")
	var status api.SyncStatus
	if err := json.Unmarshal(recorder.Body.Bytes(), &status); err != nil {
		t.Fatal(err)
	}
	if status.Auto.Phase != api.AutoSyncPhase(remotesync.AutoIdle) || status.Auto.Detail != nil {
		t.Errorf("auto with the new key = %+v, want idle without a reason", status.Auto)
	}
}
