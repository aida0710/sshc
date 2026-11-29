package testwait

import (
	"testing"
	"time"
)

// shortLimit は、上限を過ぎてから返ることを確かめるための短い上限である。
const shortLimit = 20 * time.Millisecond

func TestReachedWithinReturnsAsSoonAsTheConditionHolds(t *testing.T) {
	looks := 0
	if !ReachedWithin(Limit, func() bool { looks++; return looks == 3 }) {
		t.Fatal("a condition that held on the third look was not reached")
	}
	if looks != 3 {
		t.Fatalf("looked %d times, want to stop at the third look", looks)
	}
}

func TestReachedWithinGivesUpOnlyAfterTheLimit(t *testing.T) {
	started := time.Now()
	if ReachedWithin(shortLimit, func() bool { return false }) {
		t.Fatal("a condition that never held was reached")
	}
	if waited := time.Since(started); waited < shortLimit {
		t.Fatalf("gave up after %s, before the %s limit", waited, shortLimit)
	}
}

func TestReachedWithinLooksOnceEvenWithoutTimeLeft(t *testing.T) {
	if !ReachedWithin(0, func() bool { return true }) {
		t.Fatal("a condition that already held was not looked at")
	}
}

func TestReachedWithinEveryLooksNoMoreOftenThanTheInterval(t *testing.T) {
	const interval = 10 * time.Millisecond
	const limit = 5 * interval
	looks := 0
	ReachedWithinEvery(limit, interval, func() bool { looks++; return false })
	// 見るたびに interval 以上あけるので、始めの1回を足しても limit/interval+1 回までである。
	if most := int(limit/interval) + 1; looks > most {
		t.Fatalf("looked %d times in %s, want at most %d at an interval of %s", looks, limit, most, interval)
	}
}
