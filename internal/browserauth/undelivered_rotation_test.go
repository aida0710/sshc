package browserauth_test

import (
	"crypto/rand"
	"testing"
	"time"

	"sshc/internal/browserauth"
	"sshc/internal/session"
)

// afterTheGrace は、差し替え前の token の猶予が切れ、同じブラウザの別 tab とは見なせなくなるまでの時間である。
const afterTheGrace = 2 * time.Minute

func newEntrance(t *testing.T, store *browserauth.Store) browserauth.Entrance {
	t.Helper()
	sessions, _, err := session.NewManager(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return browserauth.Entrance{Registrations: store, Sessions: sessions}
}

func enter(t *testing.T, entrance browserauth.Entrance, token string) browserauth.Entry {
	t.Helper()
	entry, err := entrance.Recover("", token)
	if err != nil {
		t.Fatalf("Recover = %v", err)
	}
	return entry
}

func stillSignedIn(entrance browserauth.Entrance, entry browserauth.Entry) bool {
	_, valid := entrance.Sessions.WatchRevocation(entry.Credentials.SessionID)
	return valid
}

// ブラウザは受け取った token を数秒遅れてディスクに書く。その前に落ちると、次に開いたときも前の token を出す。
func TestABrowserThatCrashedBeforeSavingItsNewTokenEntersWithThePreviousOne(t *testing.T) {
	store, clock := newStore(t, randomBytes(t, 32*8))
	entrance := newEntrance(t, store)
	registered, _, err := store.Register("")
	if err != nil {
		t.Fatal(err)
	}
	enter(t, entrance, registered)

	for crash := range 3 {
		clock.advance(afterTheGrace)
		entry := enter(t, entrance, registered)
		if entry.BrowserToken == registered {
			t.Fatalf("after crash %d the token was not replaced", crash+1)
		}
	}
}

// 別の tab が新しい token を使っていても、ディスクには前の token しか無いことがある。
func TestAnotherTabUsingTheNewTokenDoesNotShutOutABrowserThatCrashesBeforeSavingIt(t *testing.T) {
	store, clock := newStore(t, randomBytes(t, 32*8))
	entrance := newEntrance(t, store)
	registered, _, err := store.Register("")
	if err != nil {
		t.Fatal(err)
	}
	replaced := enter(t, entrance, registered)
	clock.advance(2 * time.Second)
	enter(t, entrance, replaced.BrowserToken)

	clock.advance(afterTheGrace)
	enter(t, entrance, registered)
}

// 前の token は、新しい token を保存し終えたと分かったときか、猶予のあとに新しい token が使われたときに退役する。
func TestThePreviousTokenIsRetiredOnceTheNewOneIsKnownToBeSaved(t *testing.T) {
	for name, save := range map[string]func(t *testing.T, store *browserauth.Store, clock *testClock, token string){
		"the browser says so": func(t *testing.T, store *browserauth.Store, _ *testClock, token string) {
			if err := store.Confirm(token); err != nil {
				t.Fatal(err)
			}
		},
		"the browser comes back with it": func(t *testing.T, store *browserauth.Store, clock *testClock, token string) {
			clock.advance(afterTheGrace)
			if _, accepted := recover(t, store, token); !accepted {
				t.Fatal("the new token was refused")
			}
		},
		"the browser opens a sshc open URL with it": func(t *testing.T, store *browserauth.Store, _ *testClock, token string) {
			if _, issued, err := store.Register(token); err != nil || issued {
				t.Fatalf("Register(the new token) = %t, %v", issued, err)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			store, clock := newStore(t, randomBytes(t, 32*8))
			registered, _, err := store.Register("")
			if err != nil {
				t.Fatal(err)
			}
			replacement, _ := recover(t, store, registered)

			save(t, store, clock, replacement)

			clock.advance(afterTheGrace)
			copied, err := store.Recover(registered)
			if err != nil || copied.Accepted() || copied.Stolen == "" {
				t.Fatalf("Recover(the previous token) = %+v, %v; want it detected as a copy", copied, err)
			}
		})
	}
}

// 前の token を写した側が先に入り直し、token を保存し終えたと伝えなくても、正規のブラウザが前の token で戻れば
// 写した側のセッションは終わる。写した側が受け取った token も、次に出したときに複製と分かる。
func TestTheCopierLosesItsSessionWhenTheBrowserReturnsWithThePreviousToken(t *testing.T) {
	store, clock := newStore(t, randomBytes(t, 32*8))
	entrance := newEntrance(t, store)
	registered, _, err := store.Register("")
	if err != nil {
		t.Fatal(err)
	}
	copier := enter(t, entrance, registered)

	clock.advance(afterTheGrace)
	genuine := enter(t, entrance, registered)
	if stillSignedIn(entrance, copier) {
		t.Error("the copier kept its session after the browser came back")
	}
	if !stillSignedIn(entrance, genuine) {
		t.Error("the browser that came back has no session")
	}

	if _, err := entrance.Recover("", copier.BrowserToken); err == nil {
		t.Error("the token the copier received still enters")
	}
	if _, accepted := recover(t, store, genuine.BrowserToken); accepted {
		t.Error("the copied registration survived")
	}
}

// 保存し終えたと分かっていない前の token も同じブラウザの登録を指すので、サインアウトは登録を消す。
func TestABrowserWithThePreviousTokenIsRecognisedWhenSigningOut(t *testing.T) {
	store, clock := newStore(t, randomBytes(t, 32*8))
	registered, _, err := store.Register("")
	if err != nil {
		t.Fatal(err)
	}
	recover(t, store, registered)
	clock.advance(afterTheGrace)

	if err := store.ForgetOthers(registered); err != nil {
		t.Fatal(err)
	}
	if kept, err := store.HasRegistrations(); err != nil || !kept {
		t.Fatalf("signing out the others kept the caller = %t, %v", kept, err)
	}
	if forgotten, err := store.Forget(registered); err != nil || forgotten == "" {
		t.Fatalf("Forget(the previous token) = %q, %v", forgotten, err)
	}
}
