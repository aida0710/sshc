package remotesync_test

import (
	"context"
	"errors"
	"testing"

	"sshc/internal/remotesync"
)

// 画面（web/src/sync/restoredSnapshot.ts）は、復元した内容をほかのマシンへ送る方法を案内する状態を、ここで確かめる値から
// 見分ける。
func TestARestoredSnapshotStaysUnsentUntilAForcePush(t *testing.T) {
	const pastCreatedAt, headCreatedAt = "2026-12-28T02:10:00Z", "2027-01-02T01:30:00Z"
	ctx := context.Background()
	bucket := &fakeBucket{}
	machine := newInstallation(t, bucket, map[string]string{"config": "Host past\n"})
	machine.clock.Store(pastCreatedAt)
	if _, err := machine.service.PushUsing(ctx, keyOf(syncPassphrase), ""); err != nil {
		t.Fatal(err)
	}
	machine.clock.Store(headCreatedAt)
	machine.write(t, "config", "Host head\n")
	if _, err := machine.service.PushUsing(ctx, keyOf(syncPassphrase), ""); err != nil {
		t.Fatal(err)
	}
	other := newInstallation(t, bucket, map[string]string{})
	if view := once(t, autoFor(t, other, true)); view.Phase != remotesync.AutoIdle {
		t.Fatalf("the other machine did not receive the head: %+v", view)
	}

	past := revisionCreatedAt(t, machine.service, pastCreatedAt)
	preview, err := machine.service.PullHistory(ctx, syncPassphrase, past.Key, remotesync.ResolveNone)
	if err != nil {
		t.Fatal(err)
	}
	if err := applyPreview(machine.service, remotesync.ResolveNone, past.Key, preview); err != nil {
		t.Fatal(err)
	}

	state := machine.service.SyncState()
	if state.LastOperation == nil || state.LastOperation.Kind != remotesync.OperationApply || state.LastOperation.Summary.CreatedAt != pastCreatedAt {
		t.Fatalf("last operation after restoring = %+v", state.LastOperation)
	}
	if past = revisionCreatedAt(t, machine.service, pastCreatedAt); past.Relation != remotesync.HistoryAncestor {
		t.Fatalf("restored revision relation = %q", past.Relation)
	}
	view, err := machine.service.BucketStatus(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if head := revisionCreatedAt(t, machine.service, headCreatedAt); !view.LocalIsLive || view.History[0].Key != head.Key {
		t.Fatalf("bucket after restoring = %+v", view)
	}
	if _, err := machine.service.PushUsing(ctx, keyOf(syncPassphrase), ""); !errors.Is(err, remotesync.ErrNothingToPush) {
		t.Fatalf("push after restoring = %v, want ErrNothingToPush", err)
	}

	confirmation, err := machine.service.ForcePushConfirmation(ctx, remotesync.ForcePushTarget)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := machine.service.ForcePushUsing(ctx, keyOf(syncPassphrase), confirmation, ""); err != nil {
		t.Fatal(err)
	}
	if state := machine.service.SyncState(); state.LastOperation == nil || state.LastOperation.Kind != remotesync.OperationPush {
		t.Fatalf("last operation after the force push = %+v", state.LastOperation)
	}

	// 強制送信した内容はほかのマシンの履歴から分岐するので、そのマシンでは、リモートを受信する確認が要る。
	if view := once(t, autoFor(t, other, true)); view.Phase != remotesync.AutoBlocked || view.Detail != "remote_moved" {
		t.Fatalf("automatic sync of the other machine = %+v", view)
	}
	accepted, err := other.service.PullRemoteHead(ctx, syncPassphrase)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := other.service.PullAndApplyRemoteHeadUsing(ctx, keyOf(syncPassphrase), accepted.ETag, accepted.Manifest.Revision); err != nil {
		t.Fatal(err)
	}
	if got := other.read(t, "config"); got != "Host past\n" {
		t.Fatalf("config on the other machine = %q", got)
	}
}

func revisionCreatedAt(t *testing.T, service *remotesync.Service, createdAt string) remotesync.HistoryRevisionView {
	t.Helper()
	history, err := service.History(context.Background(), syncPassphrase)
	if err != nil {
		t.Fatal(err)
	}
	for _, revision := range history.Revisions {
		if revision.CreatedAt == createdAt {
			return revision
		}
	}
	t.Fatalf("no revision was created at %s: %+v", createdAt, history.Revisions)
	return remotesync.HistoryRevisionView{}
}
