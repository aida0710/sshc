package vpn

import (
	"context"
	"net"
	"strings"
	"testing"
	"time"
)

// 通っている接続があるルートは、無操作にならない。
func TestARouteWithOpenConnectionsIsNeverIdle(t *testing.T) {
	state := &routeState{}
	start := time.Date(2026, 9, 23, 12, 0, 0, 0, time.UTC)

	state.borrow()
	state.borrow()

	if idle := state.idleFor(start.Add(time.Hour)); idle != 0 {
		t.Fatalf("接続が2本あるのに無操作と数えた: %v", idle)
	}
	state.release(start)
	if idle := state.idleFor(start.Add(time.Hour)); idle != 0 {
		t.Fatalf("接続が1本残っているのに無操作と数えた: %v", idle)
	}
	state.release(start)
	if idle := state.idleFor(start.Add(30 * time.Minute)); idle != 30*time.Minute {
		t.Fatalf("最後の接続からの長さ = %v", idle)
	}
}

// 二重に閉じられても、数えるのは一度だけである。
//
// 数を間違えると、まだ使われているルートを無操作と見なして停止してしまう。
func TestClosingOneConnectionTwiceCountsOnce(t *testing.T) {
	state := &routeState{}
	start := time.Date(2026, 9, 23, 12, 0, 0, 0, time.UTC)
	state.borrow()
	state.borrow()

	near, far := net.Pipe()
	defer far.Close()
	closed := &countedConnection{Conn: near, release: func() { state.release(start) }}

	_ = closed.Close()
	_ = closed.Close()

	if open := state.openConnections(); open != 1 {
		t.Fatalf("2本のうち1本を二重に閉じたあとの接続の数 = %d, want 1", open)
	}
	if idle := state.idleFor(start.Add(time.Hour)); idle != 0 {
		t.Fatalf("1本閉じただけで無操作になった: %v", idle)
	}
}

// 一度も使われていない状態は、無操作とは呼ばない。
//
// 起動したばかりのルートを、次の接続が来る前に停止しないためである。
func TestARouteThatWasNeverUsedIsNotReportedAsIdle(t *testing.T) {
	state := &routeState{}

	if idle := state.idleFor(time.Now()); idle != 0 {
		t.Fatalf("使われる前の経路を無操作と数えた: %v", idle)
	}
}

// 起動が長引いているあいだでも、いまどこまで進んだかは読める。
//
// 段階を state.transition で守ると、起動が終わるまで状態を読む側が待たされる。
// 何分かかるか分からない相手を待っているときに、何も答えられなくなる。
func TestThePhaseIsReadableWhileAStartHoldsTheTransitionLock(t *testing.T) {
	state := &routeState{}
	if err := state.transition.lock(context.Background()); err != nil {
		t.Fatal(err)
	}
	defer state.transition.unlock()

	state.enterPhase(PhaseImage)
	if phase := state.currentPhase(); phase != PhaseImage {
		t.Fatalf("phase = %q", phase)
	}
	state.enterPhase(PhaseTunnel)
	if phase := state.currentPhase(); phase != PhaseTunnel {
		t.Fatalf("phase = %q", phase)
	}
}

// 用意していないルートは、どの段階にもいない。
func TestARouteThatIsNotBeingOpenedReportsNoPhase(t *testing.T) {
	state := &routeState{}

	if phase := state.currentPhase(); phase != "" {
		t.Fatalf("phase = %q", phase)
	}
	state.enterPhase(PhaseContainer)
	state.enterPhase("")
	if phase := state.currentPhase(); phase != "" {
		t.Fatalf("起動が終わったあとに段階が残った: %q", phase)
	}
}

// 起動しただけで一度も使われないルートも、起動した時刻から無操作を数える。
//
// 数えないと、`vpn up` だけのルートが engine の寿命のあいだ残り続ける。
func TestARouteThatWasOnlyStartedCountsIdleFromItsStart(t *testing.T) {
	state := &routeState{}
	start := time.Date(2026, 9, 23, 12, 0, 0, 0, time.UTC)

	state.markStarted(routeIdentity{profile: Profile{Name: "lab"}}, nil, start)

	if !state.idleLongerThan(start.Add(11*time.Minute), 10*time.Minute) {
		t.Fatal("起動から10分を過ぎた経路を無操作と数えなかった")
	}
}

// 前に使い終えた時刻が古くても、作り直したルートは作り直した時刻から数える。
func TestARestartedRouteForgetsTheIdleTimeOfItsPreviousUse(t *testing.T) {
	state := &routeState{}
	long := time.Date(2026, 9, 23, 12, 0, 0, 0, time.UTC)
	state.borrow()
	state.release(long)

	restarted := long.Add(time.Hour)
	state.markStarted(routeIdentity{profile: Profile{Name: "lab"}}, nil, restarted)

	if state.idleLongerThan(restarted.Add(time.Minute), 10*time.Minute) {
		t.Fatal("作り直した直後の経路を無操作と数えた")
	}
}

// 起動を待っている接続（予約）があるルートは、無操作にならない。
func TestAReservationKeepsTheRouteFromBeingIdle(t *testing.T) {
	state := &routeState{}
	start := time.Date(2026, 9, 23, 12, 0, 0, 0, time.UTC)
	state.markStarted(routeIdentity{profile: Profile{Name: "lab"}}, nil, start)

	state.borrow()

	if state.idleLongerThan(start.Add(time.Hour), 10*time.Minute) {
		t.Fatal("起動を待つ接続があるのに無操作と数えた")
	}
}

// 用意の途中のルートは、無操作として停止しない。
func TestARouteBeingPreparedIsNotIdle(t *testing.T) {
	state := &routeState{}
	start := time.Date(2026, 9, 23, 12, 0, 0, 0, time.UTC)
	state.markStarted(routeIdentity{profile: Profile{Name: "lab"}}, nil, start)

	state.enterPhase(PhaseTunnel)

	if state.idleLongerThan(start.Add(time.Hour), 10*time.Minute) {
		t.Fatal("用意の途中の経路を無操作と数えた")
	}
}

// 起動を求められたルートは、無操作の起点をいまにする。
//
// CLI は起動を求めてから engine の中継へ接続する。そのあいだに、前回の接続から数えた
// 無操作で停止されないためである。
func TestAskingForARunningRouteRestartsItsIdleClock(t *testing.T) {
	state := &routeState{}
	start := time.Date(2026, 9, 23, 12, 0, 0, 0, time.UTC)
	state.borrow()
	state.release(start)

	state.touch(start.Add(time.Hour))

	if idle := state.idleFor(start.Add(time.Hour + time.Minute)); idle != time.Minute {
		t.Fatalf("idle = %v", idle)
	}
}

// 通っている接続があるルートの起点は動かさない。
func TestTouchingARouteInUseChangesNothing(t *testing.T) {
	state := &routeState{}
	start := time.Date(2026, 9, 23, 12, 0, 0, 0, time.UTC)
	state.borrow()

	state.touch(start)

	if idle := state.idleFor(start.Add(time.Hour)); idle != 0 {
		t.Fatalf("idle = %v", idle)
	}
}

// 知らせる文は、時間のかかる段階と、ユーザーが何かをする段階だけが持つ。
func TestOnlyLongOrHumanPhasesHaveANotice(t *testing.T) {
	for phase, wanted := range map[StartPhase]bool{
		PhaseImage: true, PhaseApproval: true, PhaseContainer: false, PhaseTunnel: false, "": false,
	} {
		if got := phase.Notice() != ""; got != wanted {
			t.Errorf("%q.Notice() = %q", phase, phase.Notice())
		}
	}
}

// ルートを止めると切れる接続の数には、ルートを待っている接続も入る。画面は切断の前に
// この数を見せる。
func TestTheConnectionsAStopWouldCutIncludeThoseWaitingForTheRoute(t *testing.T) {
	state := &routeState{}
	start := time.Date(2026, 9, 29, 12, 0, 0, 0, time.UTC)

	state.borrow() // 通っている接続
	state.borrow() // ルートができるのを待っている接続
	if open := state.openConnections(); open != 2 {
		t.Fatalf("接続の数 = %d, want 2", open)
	}
	state.release(start)
	if open := state.openConnections(); open != 1 {
		t.Fatalf("1本閉じたあとの接続の数 = %d, want 1", open)
	}
}

// 設定が同じでも、シークレットが変わったルートは作り直す。WireGuard と OpenVPN では、設定
// ファイルがシークレットなので、直した設定ファイルがそのまま使われ続けないようにする。
func TestARouteIsRebuiltWhenOnlyItsSecretsChange(t *testing.T) {
	state := &routeState{}
	started := newRouteIdentity(validProfile(), validSecrets())
	state.markStarted(started, &engineRelay{}, time.Date(2026, 9, 29, 12, 0, 0, 0, time.UTC))
	edited := Secrets{WireGuard: &WireGuardSecrets{
		Config: strings.Replace(validSecrets().WireGuard.Config, "AllowedIPs = 0.0.0.0/0", "AllowedIPs = 10.9.0.0/16", 1),
	}}

	if !state.serves(newRouteIdentity(validProfile(), validSecrets())) {
		t.Fatal("同じ設定とシークレットの経路を作り直そうとした")
	}
	if state.serves(newRouteIdentity(validProfile(), edited)) {
		t.Fatal("設定ファイルを直したのに、前の経路を使い続けた")
	}
}
