package terminal

import (
	"slices"
	"strings"
)

// newCursorKeysModeObserver は、プログラムがカーソルキーのモード（DECCKM、モード 1）を変えたことを知らせる。
// 有効なあいだ、矢印と Home と End は、CSI ではなく SS3 で送る（key_sequences.go）。画面で押したキーは
// ブラウザの xterm.js が自分のモードで変えるので、エンジンがモードを要るのは、コマンドがキーを送るときだけである。
func newCursorKeysModeObserver(changed func(applicationCursorKeys bool)) *controlSequenceScanner {
	return &controlSequenceScanner{
		sequence: func(parameters string, final byte) {
			// DECSTR（CSI ! p）も、モードを初めに戻す。
			if parameters == "!" && final == 'p' {
				changed(false)
				return
			}
			modes, private := strings.CutPrefix(parameters, "?")
			if private && (final == 'h' || final == 'l') && slices.Contains(strings.Split(modes, ";"), "1") {
				changed(final == 'h')
			}
		},
		reset: func() { changed(false) },
	}
}

func (s *Session) acceptCursorKeysMode(generation uint64, applicationCursorKeys bool) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if generation == s.generation {
		s.applicationCursorKeys = applicationCursorKeys
	}
}
