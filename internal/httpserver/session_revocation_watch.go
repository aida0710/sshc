package httpserver

import "context"

// sessionRevocationWatch は、サインインのセッションが今有効かと、有効なら失効させたときに閉じるチャネルを
// 返す（session.Manager.WatchRevocation）。nil は、安全側としてサインインしていないと扱う。
type sessionRevocationWatch func(sessionID string) (revoked <-chan struct{}, valid bool)

// untilRevoked は、sessionID のセッションを失効させたら終わる context を返す。セッションが有効で
// なければ signedIn が false で、ほかの戻り値は nil である。
func (watch sessionRevocationWatch) untilRevoked(parent context.Context, sessionID string) (whileSignedIn context.Context, release context.CancelFunc, signedIn bool) {
	if watch == nil {
		return nil, nil, false
	}
	revoked, valid := watch(sessionID)
	if !valid {
		return nil, nil, false
	}
	whileSignedIn, release = contextEndedBy(parent, revoked)
	return whileSignedIn, release, true
}
