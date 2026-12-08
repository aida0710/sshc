package httpserver

import "context"

// contextEndedBy は、ended が閉じたら終わる context を返す。
//
// WebSocket のように、開くときに確かめたあとも続く通信のためにある。確かめたこと（Vault が開いている、
// サインインしている）が成り立たなくなったら、通信を切る。呼び出し側は、通信を終えたら release を呼ぶ。
func contextEndedBy(parent context.Context, ended <-chan struct{}) (until context.Context, release context.CancelFunc) {
	until, release = context.WithCancel(parent)
	go func() {
		select {
		case <-ended:
			release()
		case <-until.Done():
		}
	}()
	return until, release
}
