package remotesync_test

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/remotesync"
)

// object store が書き込んだあとで応答だけが失われると、SDK の送り直しは自分の書き込みのせいで
// 断られる。どの操作も、それを別のマシンの書き込みと取り違えない。

const replacementKey = "a different strong shared synchronization key"

// objectGetAttempts は、SDK が1つの GET を諦めるまでに送る回数。
const objectGetAttempts = 3

func TestAPushWhoseResponseIsLostIsNotTakenForAnotherMachinesPush(t *testing.T) {
	for name, keyPrefix := range map[string]string{
		"history candidate": remotesync.SnapshotPrefix,
		"live object":       remotesync.ObjectName,
	} {
		t.Run(name, func(t *testing.T) {
			bucket := &fakeBucket{}
			machine := newInstallation(t, bucket, map[string]string{"config": "Host pelican\n"})
			if _, err := machine.service.PushUsing(context.Background(), keyOf(syncPassphrase), "Initial setup"); err != nil {
				t.Fatal(err)
			}

			machine.write(t, "config", "Host dunlin\n")
			bucket.loseNextPutResponse(keyPrefix)
			result, err := machine.service.PushUsing(context.Background(), keyOf(syncPassphrase), "Change host")
			if err != nil {
				t.Fatalf("Push = %v", err)
			}
			if result.ObjectCount != 2 {
				t.Errorf("Push counted %d objects, want the history candidate and the live object", result.ObjectCount)
			}
			if got := bucket.keys(); len(got) != 3 {
				t.Errorf("bucket holds %v, want two dated snapshots and the live object", got)
			}

			// 記録した世代がリモートと合っていれば、次の送信も通る。
			machine.write(t, "config", "Host mirage\n")
			if _, err := machine.service.PushUsing(context.Background(), keyOf(syncPassphrase), "Change host again"); err != nil {
				t.Fatalf("next Push = %v", err)
			}
		})
	}
}

// 書き込めたかを確かめられなければ、別のマシンの送信とは言わず、証拠になる履歴の候補も消さない。
func TestAPushThatCannotBeConfirmedKeepsItsHistoryCandidate(t *testing.T) {
	bucket := &fakeBucket{}
	machine := newInstallation(t, bucket, map[string]string{"config": "Host pelican\n"})
	if _, err := machine.service.PushUsing(context.Background(), keyOf(syncPassphrase), "Initial setup"); err != nil {
		t.Fatal(err)
	}

	machine.write(t, "config", "Host dunlin\n")
	bucket.loseNextPutResponse(remotesync.ObjectName)
	bucket.refuseObjectGets(objectGetAttempts)
	_, err := machine.service.PushUsing(context.Background(), keyOf(syncPassphrase), "Change host")
	if !errors.Is(err, remotesync.ErrServiceUnavailable) || errors.Is(err, remotesync.ErrRemoteMoved) {
		t.Fatalf("Push = %v, want ErrServiceUnavailable", err)
	}
	if got := bucket.keys(); len(got) != 3 {
		t.Fatalf("bucket holds %v, want two dated snapshots and the live object", got)
	}
}

func TestAKeyReplacementWhoseResponseIsLostIsFinished(t *testing.T) {
	bucket := &fakeBucket{}
	machine := newInstallation(t, bucket, map[string]string{"config": "Host pelican\n"})
	if _, err := machine.service.PushUsing(context.Background(), keyOf(syncPassphrase), "Initial setup"); err != nil {
		t.Fatal(err)
	}

	bucket.loseNextPutResponse(remotesync.ObjectName)
	committed := false
	if err := machine.service.ReplaceKeyUsing(context.Background(), replacementKey, true,
		replacing(syncPassphrase, func() error { committed = true; return nil })); err != nil || !committed {
		t.Fatalf("ReplaceKey = %v, committed=%v", err, committed)
	}

	requireNoKeyRecovery(t, machine)
	requireReadableWith(t, bucket, replacementKey)
}

func TestAKeyRollbackWhoseResponseIsLostIsFinished(t *testing.T) {
	bucket := &fakeBucket{}
	machine := newInstallation(t, bucket, map[string]string{"config": "Host pelican\n"})
	if _, err := machine.service.PushUsing(context.Background(), keyOf(syncPassphrase), "Initial setup"); err != nil {
		t.Fatal(err)
	}

	commitFailed := errors.New("local commit failed")
	err := machine.service.ReplaceKeyUsing(context.Background(), replacementKey, true,
		replacing(syncPassphrase, func() error {
			bucket.loseNextPutResponse(remotesync.ObjectName)
			return commitFailed
		}))
	if !errors.Is(err, commitFailed) || errors.Is(err, remotesync.ErrRecoveryRequired) {
		t.Fatalf("ReplaceKey = %v, want only the local commit error", err)
	}

	requireNoKeyRecovery(t, machine)
	requireReadableWith(t, bucket, syncPassphrase)
}

func TestSetupWhoseResponseIsLostIsFinished(t *testing.T) {
	bucket := &fakeBucket{}
	machine := newInstallation(t, bucket, map[string]string{"config": "Host pelican\n"})

	bucket.loseNextPutResponse(remotesync.ObjectName)
	setUpTarget(t, machine, remotesync.DirectionBoth, syncPassphrase)

	requireOnlyTheSetupSnapshot(t, bucket, "", syncPassphrase)
}

// 送り直しも失敗したときは設定を保存しない。書き込めていたスナップショットを残すと、次の設定で、
// 一度も表示していないキーを求めることになる。
func TestAFailedSetupLeavesNoSnapshotUnderAKeyNobodyKnows(t *testing.T) {
	bucket := &fakeBucket{}
	machine := newInstallation(t, bucket, map[string]string{"config": "Host pelican\n"})
	inspection, err := remotesync.InspectSetupTarget(context.Background(), machine.client, machine.config)
	if err != nil {
		t.Fatal(err)
	}

	bucket.failAfterNextConditionalPut()
	persisted := false
	err = machine.service.CompleteSetup(context.Background(), machine.config, machine.credentials, machine.client,
		inspection, syncPassphrase, func() error { persisted = true; return nil })
	if !errors.Is(err, remotesync.ErrServiceUnavailable) || persisted {
		t.Fatalf("CompleteSetup = %v, persisted=%v, want ErrServiceUnavailable", err, persisted)
	}
	if got := bucket.keys(); len(got) != 0 {
		t.Fatalf("a failed setup left %v in the target", got)
	}
}

func requireNoKeyRecovery(t *testing.T, machine installation) {
	t.Helper()
	journal := filepath.Join(machine.home, ".ssh", filepath.FromSlash(remotesync.KeyRecoveryPath))
	if _, err := os.Stat(journal); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("the key recovery journal remains: %v", err)
	}
}

// requireReadableWith は、リモートのスナップショットを、新しいマシンが syncKey で受信できることを確かめる。
func requireReadableWith(t *testing.T, bucket *fakeBucket, syncKey string) {
	t.Helper()
	reader := newInstallation(t, bucket, map[string]string{})
	if _, err := reader.service.Pull(context.Background(), syncKey, remotesync.ResolveNone); err != nil {
		t.Fatalf("the remote snapshot does not open with %q: %v", syncKey, err)
	}
}
