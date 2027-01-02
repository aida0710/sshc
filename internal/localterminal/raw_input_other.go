//go:build !windows

package localterminal

import (
	"io"
	"os"
)

// RawInput は、raw モードにしたターミナル input を、打たれたとおりに読む io.Reader を返す。
// Windows のほかでは、os.File がどの文字もそのまま読む。
func RawInput(input *os.File) io.Reader { return input }
