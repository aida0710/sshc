package browserauth_test

import (
	"context"
	"crypto/rand"
	"errors"
	"os"
	"testing"

	"sshc/internal/browserauth"
	"sshc/internal/session"
)

// twoBrowsers は、登録から入り直した2つのブラウザである。
type twoBrowsers struct {
	entrance browserauth.Entrance
	store    *browserauth.Store
	sessions *session.Manager
	caller   browserauth.Entry
	other    browserauth.Entry
}

func newTwoBrowsers(t *testing.T) twoBrowsers {
	t.Helper()
	store, _ := newStore(t, randomBytes(t, 32*16))
	sessions, _, err := session.NewManager(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	entrance := browserauth.Entrance{Registrations: store, Sessions: sessions}
	enter := func() browserauth.Entry {
		registered, _, err := store.Register("")
		if err != nil {
			t.Fatal(err)
		}
		entry, err := entrance.Recover("", registered)
		if err != nil {
			t.Fatal(err)
		}
		return entry
	}
	return twoBrowsers{entrance: entrance, store: store, sessions: sessions, caller: enter(), other: enter()}
}

func (b twoBrowsers) callerIdentity() browserauth.Caller {
	return browserauth.Caller{SessionID: b.caller.Credentials.SessionID, BrowserToken: b.caller.BrowserToken}
}

func (b twoBrowsers) signedIn(entry browserauth.Entry) bool {
	_, valid := b.sessions.WatchRevocation(entry.Credentials.SessionID)
	return valid
}

func TestSigningOutTheOthersKeepsOnlyTheCallersSessionAndRegistration(t *testing.T) {
	browsers := newTwoBrowsers(t)

	if err := browsers.entrance.SignOutOthers(browsers.callerIdentity()); err != nil {
		t.Fatal(err)
	}

	if browsers.signedIn(browsers.other) {
		t.Error("the other browser is still signed in")
	}
	if _, accepted := recover(t, browsers.store, browsers.other.BrowserToken); accepted {
		t.Error("the other browser's registration still recovers a session")
	}
	if !browsers.signedIn(browsers.caller) {
		t.Error("the caller was signed out")
	}
	if _, accepted := recover(t, browsers.store, browsers.caller.BrowserToken); !accepted {
		t.Error("the caller's registration no longer recovers a session")
	}
}

// CLI からの操作には、残すブラウザが無い。
func TestSigningOutTheOthersWithoutACallerSignsOutEveryBrowser(t *testing.T) {
	browsers := newTwoBrowsers(t)

	if err := browsers.entrance.SignOutOthers(browserauth.Caller{}); err != nil {
		t.Fatal(err)
	}

	for name, entry := range map[string]browserauth.Entry{"the first": browsers.caller, "the second": browsers.other} {
		if browsers.signedIn(entry) {
			t.Errorf("%s browser is still signed in", name)
		}
		if _, accepted := recover(t, browsers.store, entry.BrowserToken); accepted {
			t.Errorf("%s browser's registration still recovers a session", name)
		}
	}
}

type recordingVault struct {
	refusal error
	changed []string
}

func (v *recordingVault) ChangeMasterPassword(_ context.Context, current, next string) error {
	if v.refusal != nil {
		return v.refusal
	}
	v.changed = append(v.changed, current+"→"+next)
	return nil
}

func TestChangingTheMasterPasswordSignsOutTheOtherBrowsers(t *testing.T) {
	browsers := newTwoBrowsers(t)
	vault := &recordingVault{}

	err := browsers.entrance.ChangeMasterPassword(context.Background(), vault, browserauth.MasterPasswordChange{
		Current: "before", Next: "after", Caller: browsers.callerIdentity(),
	})

	if err != nil || len(vault.changed) != 1 || vault.changed[0] != "before→after" {
		t.Fatalf("the change = %v, %v", vault.changed, err)
	}
	if browsers.signedIn(browsers.other) {
		t.Error("the other browser is still signed in after the master password changed")
	}
	if !browsers.signedIn(browsers.caller) {
		t.Error("the browser that changed the master password was signed out")
	}
}

func TestARefusedMasterPasswordChangeSignsNobodyOut(t *testing.T) {
	browsers := newTwoBrowsers(t)
	refusal := errors.New("the current password is wrong")

	err := browsers.entrance.ChangeMasterPassword(context.Background(), &recordingVault{refusal: refusal}, browserauth.MasterPasswordChange{
		Current: "wrong", Next: "after", Caller: browsers.callerIdentity(),
	})

	if !errors.Is(err, refusal) {
		t.Fatalf("the change = %v, want the vault's refusal", err)
	}
	if !browsers.signedIn(browsers.other) || !browsers.signedIn(browsers.caller) {
		t.Error("a refused change signed a browser out")
	}
	if _, accepted := recover(t, browsers.store, browsers.other.BrowserToken); !accepted {
		t.Error("a refused change removed the other browser's registration")
	}
}

// 失敗と返すと、ユーザーは前のパスワードでやり直して断られる。
func TestAChangeWhoseRegistrationsCouldNotBeRemovedIsToldApartFromARefusedChange(t *testing.T) {
	browsers := newTwoBrowsers(t)
	if err := os.WriteFile(browsers.store.Path(), []byte("not a registration document"), 0o600); err != nil {
		t.Fatal(err)
	}
	vault := &recordingVault{}

	err := browsers.entrance.ChangeMasterPassword(context.Background(), vault, browserauth.MasterPasswordChange{
		Current: "before", Next: "after", Caller: browsers.callerIdentity(),
	})

	if !errors.Is(err, browserauth.ErrOtherBrowsersKeptRegistrations) {
		t.Fatalf("the change = %v, want it reported as changed with the registrations kept", err)
	}
	if len(vault.changed) != 1 {
		t.Fatal("the master password was not changed")
	}
	if browsers.signedIn(browsers.other) {
		t.Error("the other browser kept its session")
	}
}
