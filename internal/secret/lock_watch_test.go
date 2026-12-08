package secret_test

import (
	"context"
	"testing"
	"time"

	"sshc/internal/testwait"
)

func closed(signal <-chan struct{}) bool {
	select {
	case <-signal:
		return true
	default:
		return false
	}
}

func TestWatchingAnOpenVaultHearsTheNextLock(t *testing.T) {
	service, _ := newClockedService(t, time.Now)
	if err := service.Initialise(passphrase); err != nil {
		t.Fatal(err)
	}

	locked, unlocked := service.WatchLock()
	if !unlocked {
		t.Fatal("an open vault was reported as locked")
	}
	if closed(locked) {
		t.Fatal("the watch heard a lock before the vault was locked")
	}

	service.Lock()
	if !closed(locked) {
		t.Fatal("the watch did not hear the lock")
	}
}

func TestWatchingALockedVaultReportsItAsLocked(t *testing.T) {
	service, _ := newClockedService(t, time.Now)
	if err := service.Initialise(passphrase); err != nil {
		t.Fatal(err)
	}
	service.Lock()

	if _, unlocked := service.WatchLock(); unlocked {
		t.Fatal("a locked vault was reported as open")
	}
}

func TestAWatchFromBeforeALockDoesNotHearTheLockAfterTheNextUnlock(t *testing.T) {
	service, _ := newClockedService(t, time.Now)
	if err := service.Initialise(passphrase); err != nil {
		t.Fatal(err)
	}
	service.Lock()
	if err := service.Unlock(passphrase); err != nil {
		t.Fatal(err)
	}

	locked, unlocked := service.WatchLock()
	if !unlocked || closed(locked) {
		t.Fatal("the vault opened again still carried the earlier lock")
	}
}

// 画面を開いていなければ、Vault の状態を尋ねる要求は来ない。それでも期限の時点でロックする。
func TestTheIdleTimeoutLocksTheVaultWithoutAnyoneAsking(t *testing.T) {
	service, _ := newClockedService(t, time.Now)
	if err := service.Initialise(passphrase); err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	go service.LockWhenIdle(ctx)

	locked, unlocked := service.WatchLock()
	if !unlocked {
		t.Fatal("the vault was locked before the idle timeout was set")
	}
	service.SetIdleTimeout(20 * time.Millisecond)

	testwait.Until(t, func() bool { return closed(locked) })
}

func TestAVaultUnlockedAgainIsLockedAtItsNewIdleTimeout(t *testing.T) {
	service, _ := newClockedService(t, time.Now)
	if err := service.Initialise(passphrase); err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	go service.LockWhenIdle(ctx)
	service.Lock()
	service.SetIdleTimeout(20 * time.Millisecond)

	if err := service.Unlock(passphrase); err != nil {
		t.Fatal(err)
	}
	// 解除から期限までのあいだに尋ねると、もうロックされていることがある。そのときは、ロックされたことが
	// そのまま確かめたいことである。
	locked, unlocked := service.WatchLock()
	if !unlocked {
		return
	}
	testwait.Until(t, func() bool { return closed(locked) })
}

func TestAVaultWithoutAnIdleTimeoutStaysOpen(t *testing.T) {
	clock := time.Date(2026, 9, 30, 0, 0, 0, 0, time.UTC)
	service, _ := newClockedService(t, func() time.Time { return clock })
	if err := service.Initialise(passphrase); err != nil {
		t.Fatal(err)
	}
	service.SetIdleTimeout(0)
	ctx, stop := context.WithCancel(context.Background())
	finished := make(chan struct{})
	go func() { defer close(finished); service.LockWhenIdle(ctx) }()

	clock = clock.Add(24 * time.Hour)
	stop()
	<-finished
	if !service.Unlocked() {
		t.Fatal("a vault without an idle timeout was locked")
	}
}
