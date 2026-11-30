package browserauth_test

import (
	"crypto/rand"
	"testing"
	"time"

	"sshc/internal/browserauth"
	"sshc/internal/session"
)

// 盗んだ側が入り直して token を差し替えたあとに、正規のブラウザが sshc open（bootstrap）で元の token を
// 添えて入り直すと、入り直し（recover）と同じく複製として検知し、盗んだ側の登録とそこから入った
// セッションを失効させる。正規のブラウザには新しい登録を発行する。
func TestABootstrapThatBringsBackARotatedAwayTokenRevokesTheThief(t *testing.T) {
	store, clock := newStore(t, randomBytes(t, 32*8))
	sessions, _, err := session.NewManager(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	entrance := browserauth.Entrance{Registrations: store, Sessions: sessions}
	original, _, err := store.Register("")
	if err != nil {
		t.Fatal(err)
	}
	thief, err := entrance.Recover("", original)
	if err != nil {
		t.Fatal(err)
	}

	clock.advance(2 * time.Minute)
	token, issued, err := entrance.Register(original)
	if err != nil || !issued || token == "" {
		t.Fatalf("Register(original after the thief rotated it) = %q, %v, %v; want a new registration", token, issued, err)
	}
	if _, accepted := recover(t, store, thief.BrowserToken); accepted {
		t.Fatal("the thief's token still recovers after the genuine browser came back with the original")
	}
	if endRequest, authenticated := sessions.BeginRequest(thief.Credentials.SessionID); authenticated {
		endRequest()
		t.Fatal("the session the thief recovered into is still valid")
	}
	if _, accepted := recover(t, store, token); !accepted {
		t.Fatal("the genuine browser's new registration does not recover")
	}
}
