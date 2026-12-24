package sftp

import "io/fs"

// SymbolicMode は、項目の種類と権限を、ls -l の先頭と同じ10文字にする。fs.FileMode の String は、setgid の
// フォルダを dgrwxr-xr-x のように、種類の後ろへ字を足して表すので、サーバーで見る ls の表示と読み比べられない。
func SymbolicMode(mode fs.FileMode) string {
	text := []byte("-rwxrwxrwx")
	text[0] = fileTypeLetter(mode)
	for index := 1; index < len(text); index++ {
		if mode&(1<<(len(text)-1-index)) == 0 {
			text[index] = '-'
		}
	}
	markSpecialBit(&text[3], mode&fs.ModeSetuid != 0, 's')
	markSpecialBit(&text[6], mode&fs.ModeSetgid != 0, 's')
	markSpecialBit(&text[9], mode&fs.ModeSticky != 0, 't')
	return string(text)
}

// markSpecialBit は、実行の位置に setuid・setgid・sticky の字を重ねる。実行の権限が無いときは、ls と同じく大文字にする。
func markSpecialBit(execute *byte, set bool, letter byte) {
	if !set {
		return
	}
	if *execute == '-' {
		letter -= 'a' - 'A'
	}
	*execute = letter
}

func fileTypeLetter(mode fs.FileMode) byte {
	switch {
	case mode.IsRegular():
		return '-'
	case mode.IsDir():
		return 'd'
	case mode&fs.ModeSymlink != 0:
		return 'l'
	case mode&fs.ModeCharDevice != 0:
		return 'c'
	case mode&fs.ModeDevice != 0:
		return 'b'
	case mode&fs.ModeNamedPipe != 0:
		return 'p'
	case mode&fs.ModeSocket != 0:
		return 's'
	default:
		return '?'
	}
}
