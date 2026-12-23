package browserauth

// Every grace token points at the current capability of its registration.
// Updating a family never extends the original grace deadlines of older tabs.
func (s *Store) repointCachedTokens(previousHash, token string) {
	for hash, recent := range s.rotations {
		if hashToken(recent.token) == previousHash {
			recent.token = token
			s.rotations[hash] = recent
		}
	}
}

// A cached capability or identifier cannot outlive the registration on disk,
// whether it was signed out, expired, evicted, or changed by another store instance.
func (s *Store) pruneRotations(registrations []registration) {
	now := s.now()
	for hash, recent := range s.rotations {
		if !now.Before(recent.until) || indexOf(registrations, hashToken(recent.token), currentHash) < 0 {
			delete(s.rotations, hash)
		}
	}
	s.identifiers.keepOnly(registrations)
}
