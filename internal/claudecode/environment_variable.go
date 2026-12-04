//go:build linux || darwin

package claudecode

import "bytes"

// lookupVariable は、NUL で区切った環境変数の並びから、name の値を返す。無ければ空を返す。同じ名前が2つあれば、
// getenv と同じく前のものを使う。空の項目は並びの終わりである。
func lookupVariable(environment []byte, name string) string {
	prefix := []byte(name + "=")
	for entry := range bytes.SplitSeq(environment, []byte{0}) {
		if len(entry) == 0 {
			break
		}
		if value, found := bytes.CutPrefix(entry, prefix); found {
			return string(value)
		}
	}
	return ""
}
