package sftp

import (
	"path"
	"unicode/utf8"
)

// maxServerFileNameBytes は、接続先に置ける名前の長さである。Linux の一般的なファイルシステムの上限に合わせる。
const maxServerFileNameBytes = 255

// temporarySiblingPath は、target の隣に置く一時ファイルのパスを、「.」と target の名前と suffix から作る。同じ引数
// からは、いつも同じパスになる。
//
// 名前が上限を超えるときだけ、target の名前の終わりを切り詰める。収まる名前を変えないのは、一時停止している転送が、
// 前に置いた一時ファイルを見つけられるようにするためである。suffix に転送の ID か乱数が入るので、切り詰めても重ならない。
func temporarySiblingPath(target, suffix string) string {
	name := path.Base(target)
	if room := maxServerFileNameBytes - len(".") - len(suffix); len(name) > room {
		name = truncateName(name, room)
	}
	return path.Join(path.Dir(target), "."+name+suffix)
}

// truncateName は、maxBytes より長い name を、UTF-8 の文字の途中で切らずに maxBytes 以下にする。UTF-8 でない名前では
// 文字の境目が見つからないことがあるので、戻るのは1文字分までにする。
func truncateName(name string, maxBytes int) string {
	end := maxBytes
	for end > maxBytes-utf8.UTFMax && !utf8.RuneStart(name[end]) {
		end--
	}
	return name[:end]
}
