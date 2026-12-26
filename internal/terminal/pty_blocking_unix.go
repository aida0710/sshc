//go:build unix && !linux

package terminal

import "os"

// readableWithDeadline は、シェルを次のエンジンへ渡さない OS では何もしない。読み込みを期限で止めることが無い。
func readableWithDeadline(file *os.File) (*os.File, error) { return file, nil }
