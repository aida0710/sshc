package remotesync_test

import (
	"context"
	"errors"
	"slices"
	"testing"

	"sshc/internal/remotesync"
)

// 受信のみのマシンを送受信に変えても、最後に同期した世代の記録はそのまま使う。次の送信が送るのは、
// このマシンで変えたものだけで、受け取った config を「足したファイル」として送り直したりしない。
func TestChangingTheDirectionKeepsTheRecordOfTheLastSync(t *testing.T) {
	ctx := context.Background()
	bucket := &fakeBucket{}
	first := newInstallation(t, bucket, map[string]string{"config": "Host bastion\n"})
	if _, err := first.service.PushUsing(ctx, keyOf(syncPassphrase), ""); err != nil {
		t.Fatal(err)
	}
	second := newInstallation(t, bucket, nil)
	second.direct(remotesync.DirectionPull)
	preview, err := second.service.Pull(ctx, syncPassphrase, remotesync.ResolveNone)
	if err != nil {
		t.Fatal(err)
	}
	if err := applyPreview(second.service, remotesync.ResolveNone, "", preview); err != nil {
		t.Fatal(err)
	}
	second.write(t, "config", "Host bastion\n  User pelican\n")
	second.write(t, "id_dunlin", "only on this machine\n")

	saved := 0
	if err := second.service.SetDirection(remotesync.DirectionBoth, func() error { saved++; return nil }); err != nil {
		t.Fatalf("SetDirection = %v", err)
	}
	if saved != 1 {
		t.Errorf("the direction was saved %d times, want once", saved)
	}
	if got := second.service.Direction(); got != remotesync.DirectionBoth {
		t.Errorf("Direction() = %q, want both", got)
	}

	draft, err := second.service.PushDraft()
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(draft.Paths.Added, []string{"id_dunlin"}) || !slices.Equal(draft.Paths.Modified, []string{"config"}) ||
		len(draft.Paths.Removed) != 0 {
		t.Errorf("the next push would send %+v, want id_dunlin added and config modified", draft.Paths)
	}
	if _, err := second.service.PushUsing(ctx, keyOf(syncPassphrase), ""); err != nil {
		t.Errorf("Push after changing the direction = %v", err)
	}
}

func TestChangingToTheSameDirectionSavesNothing(t *testing.T) {
	machine := newInstallation(t, &fakeBucket{}, map[string]string{"config": "Host bastion\n"})
	saved := 0
	if err := machine.service.SetDirection(remotesync.DirectionBoth, func() error { saved++; return nil }); err != nil {
		t.Fatalf("SetDirection = %v", err)
	}
	if saved != 0 {
		t.Errorf("the unchanged direction was saved %d times", saved)
	}
}

// 保存できなければ、このマシンは前の方向のまま動く。保存した設定と動いている方向を食い違わせない。
func TestAnUnsavedDirectionIsNotApplied(t *testing.T) {
	machine := newInstallation(t, &fakeBucket{}, map[string]string{"config": "Host bastion\n"})
	machine.direct(remotesync.DirectionPull)
	refused := errors.New("the vault refused the write")
	if err := machine.service.SetDirection(remotesync.DirectionBoth, func() error { return refused }); !errors.Is(err, refused) {
		t.Fatalf("SetDirection = %v, want the save failure", err)
	}
	if got := machine.service.Direction(); got != remotesync.DirectionPull {
		t.Errorf("Direction() = %q, want pull", got)
	}
}

func TestTheDirectionOfAnUnconfiguredMachineIsNotChanged(t *testing.T) {
	machine := newInstallation(t, &fakeBucket{}, map[string]string{"config": "Host bastion\n"})
	machine.service.Forget()
	saved := 0
	if err := machine.service.SetDirection(remotesync.DirectionPull, func() error { saved++; return nil }); !errors.Is(err, remotesync.ErrNotConfigured) {
		t.Fatalf("SetDirection = %v, want ErrNotConfigured", err)
	}
	if saved != 0 {
		t.Errorf("an unconfigured machine saved a direction %d times", saved)
	}
}
