package remoteengine

import (
	"context"
	"errors"
	"testing"
)

// connectInOrder は、呼ばれるたびに links の次の接続を返す。links より多くは接続できない。
func connectInOrder(links ...*handoffLink) func(context.Context, string) (Link, error) {
	next := make(chan *handoffLink, len(links))
	for _, link := range links {
		next <- link
	}
	return func(context.Context, string) (Link, error) {
		select {
		case link := <-next:
			return link, nil
		default:
			return nil, errors.New("connected more often than expected")
		}
	}
}

// linkWithoutEngine は、エンジンの動いていない接続先への接続である。
func linkWithoutEngine() *handoffLink {
	return &handoffLink{fakeLink: newFakeLink("", 0), exitCode: 1}
}

func (l *fakeLink) closed() bool {
	select {
	case <-l.done:
		return true
	default:
		return false
	}
}

// 接続先の設定（ユーザーやポート）が違うせいで足せなかったとき、設定を直してからの追加が、直す前の接続を
// 使い続けてはいけない。
func TestAddingAgainAfterAFailureConnectsAgain(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	wrongUser := linkWithoutEngine()
	corrected := &handoffLink{fakeLink: newFakeLink("", 0), handoff: remote.handoffDocument("v9")}
	manager := NewManager(ManagerOptions{Store: newStore(t), LocalVersion: "v9", Connect: connectInOrder(wrongUser, corrected)})
	t.Cleanup(manager.Close)

	if _, err := manager.AddEngine(context.Background(), "r100"); !errors.Is(err, ErrNotRunning) {
		t.Fatalf("AddEngine over the first connection = %v, want ErrNotRunning", err)
	}
	if !wrongUser.closed() {
		t.Error("the connection of the failed addition is still open")
	}
	if _, err := manager.AddEngine(context.Background(), "r100"); err != nil {
		t.Fatalf("AddEngine after the settings were corrected = %v", err)
	}
	if corrected.closed() {
		t.Error("the connection of the added engine was closed")
	}
}

func TestAFailedAdditionOfAnEngineAlreadyAddedKeepsItsConnection(t *testing.T) {
	store := newStore(t)
	if err := store.AddEngine(named("r100")); err != nil {
		t.Fatal(err)
	}
	link := linkWithoutEngine()
	manager := NewManager(ManagerOptions{Store: store, LocalVersion: "v9", Connect: connectInOrder(link)})
	t.Cleanup(manager.Close)

	if _, err := manager.AddEngine(context.Background(), "r100"); !errors.Is(err, ErrNotRunning) {
		t.Fatalf("AddEngine = %v, want ErrNotRunning", err)
	}

	if link.closed() {
		t.Error("the connection that the added engine uses was closed")
	}
}

// 追加をやめてすぐに足し直すと、やめた追加の後始末が、足し直しの途中に走る。
func TestAnAbandonedAdditionDoesNotCloseTheConnectionOfAnotherOne(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	link := &handoffLink{fakeLink: newFakeLink("", 0), handoff: remote.handoffDocument("v9")}
	connecting, answered := make(chan struct{}), make(chan struct{})
	manager := NewManager(ManagerOptions{Store: newProductStore(t), LocalVersion: "v9", Connect: func(context.Context, string) (Link, error) {
		close(connecting)
		<-answered
		return link, nil
	}})
	t.Cleanup(manager.Close)
	added := make(chan error, 1)
	go func() {
		_, err := manager.AddEngine(context.Background(), "r100")
		added <- err
	}()
	<-connecting

	abandoned, abandon := context.WithCancel(context.Background())
	abandon()
	if _, err := manager.AddEngine(abandoned, "r100"); !errors.Is(err, context.Canceled) {
		t.Errorf("the abandoned AddEngine = %v, want context.Canceled", err)
	}
	close(answered)

	if err := <-added; err != nil {
		t.Fatalf("the other AddEngine = %v", err)
	}
	if link.closed() {
		t.Error("the connection of the added engine was closed")
	}
}
