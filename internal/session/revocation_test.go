package session

import (
	"testing"
	"time"
)

func revocationHeard(revoked <-chan struct{}) bool {
	select {
	case <-revoked:
		return true
	default:
		return false
	}
}

func browserSession(t *testing.T, manager *Manager) Credentials {
	t.Helper()
	credentials, _, err := manager.JoinOrIssue("", "")
	if err != nil {
		t.Fatal(err)
	}
	return credentials
}

func TestWatchingASessionHearsWhenItIsRevoked(t *testing.T) {
	manager, _, err := NewManager(&distinctReader{})
	if err != nil {
		t.Fatal(err)
	}
	signedIn := browserSession(t, manager)

	revoked, valid := manager.WatchRevocation(signedIn.SessionID)
	if !valid || revocationHeard(revoked) {
		t.Fatalf("a fresh session: valid = %v, already revoked = %v", valid, revocationHeard(revoked))
	}
	manager.Revoke(signedIn.SessionID)
	if !revocationHeard(revoked) {
		t.Fatal("the watch did not hear the revocation")
	}
	if _, valid := manager.WatchRevocation(signedIn.SessionID); valid {
		t.Fatal("a revoked session was reported as valid")
	}
}

func TestWatchingASessionHearsWhenItsRegistrationIsRevoked(t *testing.T) {
	manager, _, err := NewManager(&distinctReader{})
	if err != nil {
		t.Fatal(err)
	}
	entered, _, err := manager.JoinOrIssue("", "registration-a")
	if err != nil {
		t.Fatal(err)
	}
	revoked, _ := manager.WatchRevocation(entered.SessionID)

	manager.RevokeRegistration("registration-a")

	if !revocationHeard(revoked) {
		t.Fatal("the watch did not hear the revocation of its registration")
	}
}

// 期限で消えたセッションには、あとからのサインアウトが届かない。消すときに、そのセッションで開いた通信を切る。
func TestABrowserSessionRemovedAtItsExpiryTellsItsWatchers(t *testing.T) {
	manager, _, err := NewManager(&distinctReader{})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 8, 0, 0, 0, 0, time.UTC)
	manager.SetClock(func() time.Time { return now })
	signedIn := browserSession(t, manager)
	revoked, _ := manager.WatchRevocation(signedIn.SessionID)

	now = now.Add(BrowserSessionLifetime)
	// 別のブラウザが入ると、期限に達したセッションが一覧から消える。
	browserSession(t, manager)

	if !revocationHeard(revoked) {
		t.Fatal("a session removed at its expiry left its watcher waiting")
	}
}

// リモートセッションのクライアントのエンジンが開いた入出力は、API を使わないまま打ち続けるあいだも切らない。
func TestACommandLineSessionRemovedAtItsExpiryDoesNotTellItsWatchers(t *testing.T) {
	manager, _, err := NewManager(&distinctReader{})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 8, 0, 0, 0, 0, time.UTC)
	manager.SetClock(func() time.Time { return now })
	commandLine, err := manager.IssueExpiring(Expiry{Lifetime: time.Hour, IdleTimeout: 10 * time.Minute})
	if err != nil {
		t.Fatal(err)
	}
	revoked, _ := manager.WatchRevocation(commandLine.SessionID)

	now = now.Add(11 * time.Minute)

	if _, valid := manager.WatchRevocation(commandLine.SessionID); valid {
		t.Fatal("an expired session was reported as valid")
	}
	if revocationHeard(revoked) {
		t.Fatal("the expiry of a command-line session cut what it had opened")
	}
}

func TestRevokingTheOtherBrowsersKeepsTheCallerAndTheCommandLineSessions(t *testing.T) {
	manager, _, err := NewManager(&distinctReader{})
	if err != nil {
		t.Fatal(err)
	}
	caller := browserSession(t, manager)
	other := browserSession(t, manager)
	commandLine, err := manager.IssueExpiring(Expiry{Lifetime: time.Hour})
	if err != nil {
		t.Fatal(err)
	}
	otherRevoked, _ := manager.WatchRevocation(other.SessionID)

	if revoked := manager.RevokeOtherBrowsers(caller.SessionID); revoked != 1 {
		t.Fatalf("revoked %d session(s), want the 1 other browser", revoked)
	}

	if !revocationHeard(otherRevoked) {
		t.Fatal("the other browser's session was not revoked")
	}
	for name, kept := range map[string]Credentials{"the caller": caller, "the command line": commandLine} {
		if _, valid := manager.WatchRevocation(kept.SessionID); !valid {
			t.Errorf("%s lost its session", name)
		}
	}
}

func TestRevokingTheOtherBrowsersWithNoCallerRevokesEveryBrowser(t *testing.T) {
	manager, _, err := NewManager(&distinctReader{})
	if err != nil {
		t.Fatal(err)
	}
	first := browserSession(t, manager)
	second := browserSession(t, manager)

	if revoked := manager.RevokeOtherBrowsers(""); revoked != 2 {
		t.Fatalf("revoked %d session(s), want both browsers", revoked)
	}
	for _, gone := range []Credentials{first, second} {
		if _, valid := manager.WatchRevocation(gone.SessionID); valid {
			t.Error("a browser kept its session")
		}
	}
}
