package terminal

import (
	"crypto/rand"
	"crypto/subtle"
	"io"
	"sync"
	"time"

	"sshc/internal/randomid"
)

// TicketTTL は、発行から引き換えまでに許される時間である。
const TicketTTL = 10 * time.Second

// Tickets は、WebSocket のアップグレードを認可する使い捨てのシークレットを持つ。
type Tickets struct {
	// Now と Random は、テストが時計と値を固定するためにここにある。
	Now    func() time.Time
	Random io.Reader
	// TTL は 0 なら TicketTTL。
	TTL time.Duration

	mutex  sync.Mutex
	issued map[string]ticket
}

type ticket struct {
	claim   TicketClaim
	expires time.Time
}

// TicketClaim は、チケット1枚に結び付けるものである。発行したあとは変えられない。
type TicketClaim struct {
	// SessionID は、接続するターミナルのセッション。
	SessionID string
	// Cursor は、出力を流し直し始める位置。WebSocket の URL ではなく、1度しか使えないシークレットの中に
	// 持つ。そのため、チケットを発行したあとに、どのバイトを流し直すかを呼び出し側が変えることはできない。
	Cursor uint64
	// Requester は、チケットを求めたサインインのセッション。入出力は、このセッションが失効したら切る。
	Requester string
}

func (t *Tickets) now() time.Time {
	if t.Now == nil {
		return time.Now()
	}
	return t.Now()
}

func (t *Tickets) ttl() time.Duration {
	if t.TTL <= 0 {
		return TicketTTL
	}
	return t.TTL
}

func (t *Tickets) random() io.Reader {
	if t.Random == nil {
		return rand.Reader
	}
	return t.Random
}

// Issue は、claim に束縛された使い捨てのチケットを作る。
func (t *Tickets) Issue(claim TicketClaim) (string, error) {
	token, err := randomid.Token(t.random())
	if err != nil {
		return "", err
	}

	t.mutex.Lock()
	defer t.mutex.Unlock()
	if t.issued == nil {
		t.issued = map[string]ticket{}
	}
	t.sweep()
	t.issued[token] = ticket{claim: claim, expires: t.now().Add(t.ttl())}
	return token, nil
}

// Redeem は、そのチケットに結び付けたものを返し、チケットを使い切る。
func (t *Tickets) Redeem(token string) (TicketClaim, bool) {
	if token == "" {
		return TicketClaim{}, false
	}
	t.mutex.Lock()
	defer t.mutex.Unlock()
	t.sweep()
	for candidate, entry := range t.issued {
		if len(candidate) == len(token) &&
			subtle.ConstantTimeCompare([]byte(candidate), []byte(token)) == 1 {
			delete(t.issued, candidate)
			return entry.claim, true
		}
	}
	return TicketClaim{}, false
}

// Forget は、あるセッションに対して発行済みのチケットをすべて捨てる。
func (t *Tickets) Forget(sessionID string) {
	t.mutex.Lock()
	defer t.mutex.Unlock()
	for token, entry := range t.issued {
		if entry.claim.SessionID == sessionID {
			delete(t.issued, token)
		}
	}
}

func (t *Tickets) sweep() {
	now := t.now()
	for token, entry := range t.issued {
		if !entry.expires.After(now) {
			delete(t.issued, token)
		}
	}
}
