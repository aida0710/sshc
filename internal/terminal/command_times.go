package terminal

import (
	"strconv"
	"time"
)

// ブラウザは、それぞれのコマンドがいつ始まり、どれだけかかったかを出す。ずっとあとでつないだときに流し直す
// 出力についても出す（web/src/terminal/commandBlocks.ts）。シェルの OSC 133;C と OSC 133;D は時刻を持たない
// ので、エンジンは、それぞれを見た時刻を、その印の終わりの直後に、出力へ書く。読んだかたまりの終わりは、別の
// シーケンスや文字の途中のことがある。そこへ書くと、ターミナルは途中のシーケンスを打ち切り、残りを字として出す。
//
//	OSC 7742 ; C ; <Unix のミリ秒> BEL   OSC 133;C（コマンドが始まった）
//	OSC 7742 ; D ; <Unix のミリ秒> BEL   OSC 133;D（コマンドが終わった）
//
// 番号は sshc 独自のものである。ほかのターミナルは知らない OSC を無視し、PlainTextFrom は、CLI が読む文字から
// これを除く。
const commandTimeOSC = "7742"

// commandTime は、エンジンが、コマンドの開始（'C'）か終了（'D'）を見た時刻である。
type commandTime struct {
	kind byte
	at   time.Time
	// end は、読んだかたまりの中で、OSC 133;C か D が終わった次の位置である。
	end int
}

// withCommandTimes は、読んだかたまりに、times の時刻をそれぞれの印の直後へ挟んだものを返す。times は、かたまりの
// 中の順に並んでいる。
func withCommandTimes(chunk []byte, times []commandTime) []byte {
	if len(times) == 0 {
		return chunk
	}
	var output []byte
	written := 0
	for _, mark := range times {
		output = append(output, chunk[written:mark.end]...)
		output = appendCommandTime(output, mark)
		written = mark.end
	}
	return append(output, chunk[written:]...)
}

func appendCommandTime(output []byte, mark commandTime) []byte {
	output = append(output, "\x1b]"+commandTimeOSC+";"...)
	output = append(output, mark.kind, ';')
	output = strconv.AppendInt(output, mark.at.UnixMilli(), 10)
	return append(output, '\a')
}
