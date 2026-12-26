package terminalrestore

import (
	"crypto/rand"
	"slices"
	"sync"

	"sshc/internal/randomid"
	"sshc/internal/storage"
)

// Service holds the offer: the sessions the previous engine left open, until
// the user opens them again or declines.
type Service struct {
	store store
	mutex sync.Mutex
	offer []Session
	// offerID names the offer this engine started with, or is empty when there
	// is none. Each engine start draws a new one, so a screen that keeps
	// listing sessions across a restart of the engine still sees a new offer.
	offerID string
	// recorded is what the record on disk holds, so that Save does not write
	// the same sessions again.
	recorded []Session
}

// NewService reads what the previous engine saved. A record that cannot be
// read is reported and offers nothing; the next stop replaces it.
func NewService(workspace *storage.Workspace) (*Service, error) {
	service := &Service{store: store{workspace: workspace}}
	offer, err := service.store.load()
	service.offer = offer
	service.recorded = offer
	if len(offer) > 0 {
		id, idErr := randomid.Token(rand.Reader)
		if idErr != nil {
			return service, idErr
		}
		service.offerID = id
	}
	return service, err
}

// OfferID names the offer waiting to be answered, or is empty when nothing
// waits.
func (s *Service) OfferID() string {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.offerID
}

// Offer returns the sessions waiting to be opened again.
func (s *Service) Offer() []Session {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return append([]Session(nil), s.offer...)
}

// Take returns the offer and ends it. The caller opens the sessions.
func (s *Service) Take() ([]Session, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	taken := s.offer
	s.offer, s.offerID = nil, ""
	if err := s.store.save(nil); err != nil {
		return taken, err
	}
	s.recorded = nil
	return taken, nil
}

// Decline ends the offer without opening anything.
func (s *Service) Decline() error {
	_, err := s.Take()
	return err
}

// ContinueWithoutReopening は、前のエンジンから引き継いで動いているセッション open を、申し出から除く。止まるエンジンは、
// 引き継がせるセッションも記録しておく。引き継げなかったものだけが、申し出に残る。
func (s *Service) ContinueWithoutReopening(open []Session) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	s.offer = withoutReopened(s.offer, open)
	if len(s.offer) == 0 {
		s.offer, s.offerID = nil, ""
	}
}

// Save records the sessions open now for the next engine. The engine calls it
// while it runs, as the sessions change, so that an engine ended without
// stopping (a phone's system closing the app, a crash) still leaves them, and
// once more as it stops. An offer still unanswered is kept in front of them,
// so stopping before answering does not lose it. An offered session the user
// opened again by hand is recorded once, as the open one, so the next offer
// does not open it twice. A record that already holds the same sessions is not
// written again.
func (s *Service) Save(open []Session) error {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	sessions := append(withoutReopened(s.offer, open), open...)
	if len(sessions) > MaxSessions {
		sessions = sessions[:MaxSessions]
	}
	if slices.Equal(sessions, s.recorded) {
		return nil
	}
	if err := s.store.save(sessions); err != nil {
		return err
	}
	s.recorded = sessions
	return nil
}

// withoutReopened returns the offered sessions that are not among open, each
// open session accounting for one offered session at most: two sessions to a
// host offered and one opened again leave one offered. A session opened by
// hand starts elsewhere and has no name yet, so it is matched by what it
// connects to and the workspace it is in.
func withoutReopened(offered, open []Session) []Session {
	reopened := make(map[Session]int, len(open))
	for _, session := range open {
		reopened[session.connection()]++
	}
	remaining := make([]Session, 0, len(offered))
	for _, session := range offered {
		if key := session.connection(); reopened[key] > 0 {
			reopened[key]--
			continue
		}
		remaining = append(remaining, session)
	}
	return remaining
}

// connection keeps what a session connects to and where it is shown.
func (s Session) connection() Session {
	return Session{Kind: s.Kind, Alias: s.Alias, ShellProfile: s.ShellProfile, Workspace: s.Workspace}
}
