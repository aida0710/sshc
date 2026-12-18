package httpserver

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/api"
	"sshc/internal/application"
)

func TestADeletedHostCanBeUndoneOnceAndTheSecondUndoIsRefused(t *testing.T) {
	harness := newConfigHarness(t)
	deleted := harness.call(t, http.MethodPost, "/api/v1/config/save", application.EditRequest{
		Kind:  application.EditDeleteHosts,
		Hosts: []application.HostIdentity{{Path: "config", Alias: "bastion"}},
		Bases: []application.FileBase{{Path: "config", Base: handlerConfig}},
	}, true, true)
	if deleted.Code != http.StatusOK {
		t.Fatalf("delete = %d, body %s", deleted.Code, deleted.Body.String())
	}
	var saved application.SaveResult
	if err := json.Unmarshal(deleted.Body.Bytes(), &saved); err != nil {
		t.Fatal(err)
	}
	if saved.UndoSeconds != 30 {
		t.Fatalf("the deletion offers undo for %d seconds, want 30", saved.UndoSeconds)
	}

	undone := harness.call(t, http.MethodPost, "/api/v1/history/undo", api.UndoChangeRequest{TransactionId: saved.TransactionID}, true, true)
	if undone.Code != http.StatusOK {
		t.Fatalf("undo = %d, body %s", undone.Code, undone.Body.String())
	}
	if contents, err := os.ReadFile(filepath.Join(harness.root, "config")); err != nil || string(contents) != handlerConfig {
		t.Fatalf("config after undoing = %q, %v", contents, err)
	}

	again := harness.call(t, http.MethodPost, "/api/v1/history/undo", api.UndoChangeRequest{TransactionId: saved.TransactionID}, true, true)
	if again.Code != http.StatusConflict || problemCode(t, again.Body.Bytes()) != "changed_after_deletion" {
		t.Fatalf("second undo = %d, body %s", again.Code, again.Body.String())
	}
}

func TestUndoingAChangeThatIsNotADeletionIsRefused(t *testing.T) {
	harness := newConfigHarness(t)
	edited := harness.call(t, http.MethodPost, "/api/v1/config/save", application.EditRequest{
		Kind: application.EditFileRaw, Path: "config", Base: handlerConfig, Raw: handlerConfig + "\nHost mirage\n\tHostName 192.0.2.5\n",
	}, true, true)
	var saved application.SaveResult
	if err := json.Unmarshal(edited.Body.Bytes(), &saved); err != nil {
		t.Fatal(err)
	}
	if saved.UndoSeconds != 0 {
		t.Fatalf("an edit offers undo for %d seconds", saved.UndoSeconds)
	}

	refused := harness.call(t, http.MethodPost, "/api/v1/history/undo", api.UndoChangeRequest{TransactionId: saved.TransactionID}, true, true)
	if refused.Code != http.StatusConflict || problemCode(t, refused.Body.Bytes()) != "undo_unavailable" {
		t.Fatalf("undo of an edit = %d, body %s", refused.Code, refused.Body.String())
	}
}
