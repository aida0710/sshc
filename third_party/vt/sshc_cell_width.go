package vt

// sshc がこのパッケージの写しに足したもの（README.sshc.md）。字の幅を、ブラウザのターミナルと同じに数える。
//
// ブラウザのターミナル（web/src/terminal/unicodeWidths.ts）は、字のまとまりの処理（モード 2027）が無効のあいだ、
// 符号位置ごとに幅を数える。bash などのプログラムの数え方（wcwidth）と同じである。幅0の字（結合文字、VS16、ZWJ）は
// 前の字のマスに入り、その幅を変えない。肌の色の修飾や ZWJ のあとの絵文字は、自分のマスを取る。モードが有効の
// あいだは、字のまとまりが1つのマスに入る。上流は、モードにかかわらず字のまとまりごとに数えるので、絵文字の並びの
// ある行で桁がずれ、折り返す位置も変わる。

import (
	"slices"
	"sync"

	uv "github.com/charmbracelet/ultraviolet"
)

// basicPlaneSize は、基本多言語面の符号位置の数である。この面の字の幅は、表を引かずに配列から読む。
const basicPlaneSize = 0x10000

// basicPlaneWidths は、基本多言語面の符号位置ごとの幅である。ブラウザのターミナルの basicPlane と同じに作る。
var basicPlaneWidths = sync.OnceValue(func() *[basicPlaneSize]uint8 {
	widths := new([basicPlaneSize]uint8)
	for index := range widths {
		widths[index] = 1
	}
	mark := func(ranges []rune, width uint8) {
		for index := 0; index < len(ranges); index += 2 {
			first, last := ranges[index], min(ranges[index+1], basicPlaneSize-1)
			for r := first; r <= last; r++ {
				widths[r] = width
			}
		}
	}
	mark(zeroWidthRanges, 0)
	mark(wideRanges, 2)
	return widths
})

// cellWidth は、符号位置 r の幅（0・1・2）である。表は、ブラウザのターミナルの表と同じ生成元から作る
// （scripts/unicode/generate-terminal-widths.py）。制御文字はパーサーが扱うので、ここには来ない。
func cellWidth(r rune) int {
	switch {
	case r < 0:
		return 1
	case r < basicPlaneSize:
		return int(basicPlaneWidths()[r])
	case inRanges(r, zeroWidthRanges):
		return 0
	case inRanges(r, wideRanges):
		return 2
	}
	return 1
}

// inRanges は、[first, last] の組を並べた ranges のどれかに r が入るかを返す。
func inRanges(r rune, ranges []rune) bool {
	// r 以上の最初の値が組の終わり（奇数番目）か、r に等しい組の始まりなら、r は組の中にある。
	index, found := slices.BinarySearch(ranges, r)
	return found || index%2 == 1
}

// rowNeedsGraphemeClusters は、行 line に、符号位置ごとに書くと同じマスにならない字（字のまとまりの処理が有効の
// あいだに書いた絵文字の並びなど）があるかを返す。
func rowNeedsGraphemeClusters(line uv.Line) bool {
	for index := range line {
		if cell := &line[index]; len(cell.Content) > 1 && !fitsItsCellByCodePoint(cell) {
			return true
		}
	}
	return false
}

// fitsItsCellByCodePoint は、マス cell の中身を符号位置ごとに書いても、その幅の1つのマスになるかを返す。先頭の
// 符号位置がマスの幅で、続く符号位置がどれも幅0のときである。
func fitsItsCellByCodePoint(cell *uv.Cell) bool {
	first := true
	for _, r := range cell.Content {
		switch width := cellWidth(r); {
		case first:
			if width != cell.Width {
				return false
			}
			first = false
		case width != 0:
			return false
		}
	}
	return true
}
