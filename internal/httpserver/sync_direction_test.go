package httpserver

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"

	"sshc/internal/api"
	"sshc/internal/remotesync"
)

// 方向だけを変えるのに、アクセスキーとシークレットと同期専用の鍵を送らせない。
func TestTheDirectionAloneChangesWithTheSavedSettings(t *testing.T) {
	engine, service := syncEngine(t)
	if recorder := sendSync(t, engine, http.MethodPut, syncSetupPath, syncSetupBody(t, map[string]any{"direction": "pull"})); recorder.Code != http.StatusOK {
		t.Fatalf("setup = %d: %s", recorder.Code, recorder.Body.String())
	}

	recorder := sendSync(t, engine, http.MethodPut, "/api/v1/sync/direction", `{"direction":"both"}`)
	if recorder.Code != http.StatusOK {
		t.Fatalf("PUT /direction = %d: %s", recorder.Code, recorder.Body.String())
	}
	var status api.SyncStatus
	if err := json.Unmarshal(recorder.Body.Bytes(), &status); err != nil {
		t.Fatal(err)
	}
	if status.Direction != api.SyncDirection("both") || !status.Configured {
		t.Errorf("the response reports direction %q, configured %v; want both and still configured", status.Direction, status.Configured)
	}
	if got := service.Direction(); got != remotesync.DirectionBoth {
		t.Errorf("the service moves data %q, want both", got)
	}

	// Vault に保存してある。メモリの接続一式を手放すと（Vault のロックと同じ）、次の要求は Vault から組み直す。
	service.Forget()
	restored := sendSync(t, engine, http.MethodGet, "/api/v1/sync", "")
	var after api.SyncStatus
	if err := json.Unmarshal(restored.Body.Bytes(), &after); err != nil {
		t.Fatal(err)
	}
	if after.Direction != api.SyncDirection("both") || !after.Configured {
		t.Errorf("rebuilt from the vault, the direction is %q (configured %v), want both", after.Direction, after.Configured)
	}
}

func TestAnUnknownDirectionChangesNothing(t *testing.T) {
	engine, service := syncEngine(t)
	if recorder := sendSync(t, engine, http.MethodPut, syncSetupPath, syncSetupBody(t, map[string]any{"direction": "pull"})); recorder.Code != http.StatusOK {
		t.Fatalf("setup = %d: %s", recorder.Code, recorder.Body.String())
	}
	if recorder := sendSync(t, engine, http.MethodPut, "/api/v1/sync/direction", `{"direction":"sideways"}`); recorder.Code != http.StatusBadRequest {
		t.Fatalf("PUT /direction sideways = %d, want 400: %s", recorder.Code, recorder.Body.String())
	}
	if got := service.Direction(); got != remotesync.DirectionPull {
		t.Errorf("direction = %q after a refused request, want the previous pull", got)
	}
}

func TestTheDirectionOfAMachineWithoutSyncIsAConflict(t *testing.T) {
	engine, _ := syncEngine(t)
	recorder := sendSync(t, engine, http.MethodPut, "/api/v1/sync/direction", `{"direction":"pull"}`)
	if recorder.Code != http.StatusConflict {
		t.Fatalf("PUT /direction before setup = %d, want 409: %s", recorder.Code, recorder.Body.String())
	}
	var refusal struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &refusal); err != nil {
		t.Fatal(err)
	}
	if refusal.Code != "sync_not_configured" {
		t.Errorf("code = %q, want sync_not_configured", refusal.Code)
	}
}

// 次の送信が送るパスを、方向を変える前の確かめに使えるよう、下書きに並べる。
func TestThePushDraftListsThePathsTheNextPushSends(t *testing.T) {
	engine, _, _ := measuredSyncEngine(t, &measuredSyncBucket{}, map[string]string{"id_dunlin": "only on this machine\n"})

	recorder := sendSync(t, engine, http.MethodGet, "/api/v1/sync/push", "")
	if recorder.Code != http.StatusOK {
		t.Fatalf("GET /push = %d: %s", recorder.Code, recorder.Body.String())
	}
	var draft api.SyncPushDraft
	if err := json.Unmarshal(recorder.Body.Bytes(), &draft); err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(draft.Paths.Added, "id_dunlin") || len(draft.Paths.Added) != draft.Added {
		t.Errorf("draft = %+v, want id_dunlin among the %d added paths", draft.Paths, draft.Added)
	}
	if draft.Paths.Modified == nil || draft.Paths.Removed == nil {
		t.Errorf("an empty kind is sent as null instead of an empty list: %s", recorder.Body.String())
	}
}
