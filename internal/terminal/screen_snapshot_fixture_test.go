package terminal

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sshc/third_party/vt"
)

// screenSnapshotFixtures は、エンジンが書き出した画面を、web/src/terminal/screenSnapshot.test.ts のために置く
// 場所である。その試験は、画面を1つずつ、あとに続く出力と一緒に xterm.js へ書き、出力のすべてを読んだ
// ターミナルと比べる。スナップショットを変えたあとは、SSHC_UPDATE_TESTDATA=1 を付けてこの試験を走らせ、
// ファイルを書き直す。
var screenSnapshotFixtures = filepath.Join("testdata", "screen-snapshots.json")

type screenSnapshotFixture struct {
	Name string `json:"name"`
	Cols int    `json:"cols"`
	Rows int    `json:"rows"`
	// Output は、プログラムが書いたすべてである。Tail は、チェックポイントのあとに書いたものである。
	Output string `json:"output"`
	Tail   string `json:"tail"`
	// Screen は、チェックポイントとしてエンジンが送るものである。
	Screen string `json:"screen"`
}

func snapshotFixture(t *testing.T, name string, cols, rows int, before, after string) screenSnapshotFixture {
	t.Helper()
	emulator := vt.NewSnapshotEmulator(cols, rows)
	_, _ = emulator.WriteString(before)
	if !emulator.AtGround() {
		t.Fatalf("%s: the checkpoint is inside an escape sequence", name)
	}
	return screenSnapshotFixture{Name: name, Cols: cols, Rows: rows, Output: before + after, Tail: after, Screen: emulator.Snapshot()}
}

func screenSnapshotCases(t *testing.T) []screenSnapshotFixture {
	var fullScreen strings.Builder
	fullScreen.WriteString("\x1b[?1049h\x1b[?1000h\x1b[?1002h\x1b[?1006h\x1b[?2004h\x1b[>1u\x1b[2J")
	for row := 1; row < 10; row++ {
		fmt.Fprintf(&fullScreen, "\x1b[%d;1H\x1b[1;38;5;%dm●\x1b[0m Message %d \x1b[48;2;30;60;90m done \x1b[0m", row, 160+row, row)
	}
	var shell strings.Builder
	for line := 1; line <= 30; line++ {
		fmt.Fprintf(&shell, "\x1b[3%dmline %d\x1b[0m of the build log\r\n", line%8, line)
	}
	shell.WriteString("$ ")

	return []screenSnapshotFixture{
		snapshotFixture(t, "a full-screen program that rewrites one row", 40, 12, fullScreen.String(),
			"\x1b[?2026h\x1b[12;1H\x1b[2K| Working 7\x1b[?2026l\x1b[5;3Hchanged"),
		snapshotFixture(t, "leaving the alternate screen gives the normal screen and its cursor back", 40, 10,
			"$ build\r\nok\r\n$ claude\x1b[?1049h\x1b[2J\x1b[Hdrawn on the alternate screen", "\x1b[?1049l\r\n$ "),
		snapshotFixture(t, "a shell whose output scrolled", 50, 8, shell.String(), "make test\r\nPASS\r\n$ "),
		snapshotFixture(t, "wide characters and emoji keep the rest of the row in place", 40, 6,
			"日本語のテキスト 🎉 rest\r\n● ⏺ ✻ marks\r\n", "\x1b[1;1H\x1b[30Cend"),
		snapshotFixture(t, "a row filled to the last column waits to wrap", 10, 4, "0123456789", "X"),
		snapshotFixture(t, "a wide character that does not fit in the last column goes to the next row", 40, 4,
			strings.Repeat("a", 37)+"日本", "x\r\nnext"),
		snapshotFixture(t, "a wide character that does not fit leaves the last column in its pen", 40, 4,
			"\x1b[31;44m"+strings.Repeat("a", 39)+"日", "\x1b[0mx"),
		snapshotFixture(t, "a wide character that does not fit on the bottom row scrolls the screen", 40, 2,
			"top\r\n"+strings.Repeat("a", 39)+"日", "x"),
		snapshotFixture(t, "a wide character that fills the last two columns waits to wrap", 40, 4,
			strings.Repeat("a", 38)+"日", "x"),
		snapshotFixture(t, "a wide character that fills the last two columns waits to wrap for a wide one", 40, 4,
			strings.Repeat("a", 38)+"日", "本"),
		snapshotFixture(t, "wraparound off leaves out a wide character that does not fit", 40, 4,
			"\x1b[?7l"+strings.Repeat("a", 40)+"日", "\r\nnext"),
		snapshotFixture(t, "inserting characters pushes a wide character off the right edge", 40, 2,
			"top\r\n"+strings.Repeat("a", 38)+"日\x1b[2;1H\x1b[@", "x"),
		snapshotFixture(t, "inserting a character before a wide character moves it right", 40, 3,
			"日本ab\x1b[1;1H\x1b[@", "\x1b[2;1Hy"),
		snapshotFixture(t, "deleting a character before a wide character moves it left", 40, 3,
			"$ echo x日本\x1b[1;8H\x1b[P", "\x1b[2;1Hy"),
		snapshotFixture(t, "deleting the left half of a wide character erases the other half", 40, 3,
			"日本ab\x1b[1;1H\x1b[P", "\x1b[2;1Hy"),
		snapshotFixture(t, "deleting the right half of a wide character erases the other half", 40, 3,
			"a日本b\x1b[1;3H\x1b[P", "\x1b[2;1Hy"),
		snapshotFixture(t, "deleting from the right half of a wide character through the next one erases both", 40, 3,
			"a日本b\x1b[1;3H\x1b[2P", "\x1b[2;1Hy"),
		snapshotFixture(t, "deleting a character ends the wait to wrap after a wide character", 40, 3,
			strings.Repeat("a", 38)+"日\x1b[P", "x"),
		snapshotFixture(t, "inserting a line ends the wait to wrap after a wide character", 40, 3,
			strings.Repeat("a", 38)+"日\x1b[L", "x"),
		snapshotFixture(t, "a reverse index ends the wait to wrap after a wide character", 40, 3,
			"\r\n"+strings.Repeat("a", 38)+"日\x1bM", "x"),
		snapshotFixture(t, "restoring the cursor ends the wait to wrap after a wide character", 40, 3,
			strings.Repeat("a", 38)+"日\x1b7\x1b8", "x"),
		snapshotFixture(t, "a wide character written over the left half of another erases it whole", 40, 3,
			"a語x\r日", "\x1b[2;1Hy"),
		snapshotFixture(t, "the half of a wide character left by a narrow one is blank in the pen", 40, 3,
			"ab語\x1b[41m\rxyz", "\x1b[0m\x1b[2;1Hy"),
		snapshotFixture(t, "the half of a wide character left by a wide one is blank in the pen", 40, 3,
			"語x\x1b[41m\x1b[1;2H日", "\x1b[0m\x1b[2;1Hy"),
		snapshotFixture(t, "the half of a wide character left before the last column emptied for a wide one is blank in the pen", 10, 3,
			"aaaaaaaa語\x1b[41m\x1b[1;10H日", "\x1b[0mx"),
		snapshotFixture(t, "erasing to the end of the row keeps the last column of a coloured word that fills the row", 40, 3,
			strings.Repeat("a", 35)+"\x1b[01;31m\x1b[Kmatch\x1b[m\x1b[K", "\r\nnext"),
		snapshotFixture(t, "erasing to the end of the row keeps a wide character that fills the last two columns", 40, 3,
			strings.Repeat("a", 38)+"日\x1b[K", "x"),
		snapshotFixture(t, "erasing to the end of the screen keeps a wide character that fills the last two columns", 40, 3,
			"\x1b[3;1Hbelow\x1b[1;1H"+strings.Repeat("a", 38)+"日\x1b[J", "x"),
		snapshotFixture(t, "erasing from the top to the cursor keeps the rest of its row", 30, 4,
			"first\r\nsecond row\r\nthird\x1b[2;3H\x1b[1J", "x"),
		snapshotFixture(t, "inserting a character above the scroll region shifts the row", 30, 4,
			"abcdef\x1b[2;3r\x1b[@", "x"),
		snapshotFixture(t, "deleting a character above the scroll region shifts the row", 30, 4,
			"abcdef\x1b[2;3r\x1b[P", "x"),
		snapshotFixture(t, "next line moves to the start of the next row and scrolls on the bottom one", 30, 3,
			"top\x1b[3;1Hab\x1bEcd", "\x1bEef"),
		snapshotFixture(t, "the cursor and the pen saved with SCOSC come back with SCORC", 30, 4,
			"ab\x1b[41m\x1b[s\x1b[0m\r\ncd", "\x1b[uX"),
		snapshotFixture(t, "inserting a line in a scroll region below the top row keeps the cursor on its row", 20, 4,
			"\x1b[2;4r\x1b[2;1Hab\x1b[L", "x"),
		snapshotFixture(t, "deleting a line in a scroll region below the top row keeps the cursor on its row", 20, 4,
			"\x1b[2;4r\x1b[2;1Hab\r\ncd\x1b[2;2H\x1b[M", "x"),
		snapshotFixture(t, "erasing from the right half of a wide character erases its left half in the background of the time", 20, 3,
			"\x1b[41m語\x1b[44m\x1b[1;2H\x1b[K", "\x1b[0m\x1b[2;1Hy"),
		snapshotFixture(t, "erasing the left half of a wide character erases its right half in the background of the time", 20, 3,
			"\x1b[41m語\x1b[44m\x1b[1;1H\x1b[X", "\x1b[0m\x1b[2;1Hy"),
		snapshotFixture(t, "entering the alternate screen keeps the cursor where it was", 20, 3,
			"\r\nab\x1b[?1049h", "X"),
		snapshotFixture(t, "the alternate screen starts in the background of the time", 20, 3,
			"\x1b[44m\x1b[?1049h", "\x1b[0mX"),
		snapshotFixture(t, "mode 47 shows the alternate screen and leaves its cursor to the normal one", 20, 3,
			"ab\x1b[?47hon the alternate screen\x1b[3;5H", "\x1b[?47lX"),
		snapshotFixture(t, "leaving the alternate screen with mode 1047 keeps the cursor where it was there", 20, 3,
			"ab\x1b[?1047h\x1b[3;5H", "\x1b[?1047lX"),
		snapshotFixture(t, "the wait to wrap carries over to the alternate screen", 20, 3,
			strings.Repeat("a", 20)+"\x1b[?1047h", "w"),
		snapshotFixture(t, "mode 1049 reset on the normal screen restores the saved cursor", 20, 3,
			"ab\x1b7cd", "\x1b[?1049lX"),
		snapshotFixture(t, "a wide character that fills the last two columns waits to wrap in origin mode", 40, 4,
			"\x1b[?6h\x1b[2;4r\x1b[1;1H"+strings.Repeat("a", 38)+"日", "x"),
		snapshotFixture(t, "setting origin mode moves the cursor to the top of the scroll region", 20, 3,
			"ab\x1b[2;3r\x1b[1;2H\x1b[?6h", "X"),
		snapshotFixture(t, "resetting origin mode moves the cursor to the top left", 20, 3,
			"ab\x1b[?6l", "X"),
		snapshotFixture(t, "a carriage return in origin mode keeps the cursor on its row", 20, 4,
			"\x1b[?6h\x1b[2;4r\x1b[1;6Hab\r", "X"),
		snapshotFixture(t, "a repeat after a wide character repeats it", 10, 3,
			"語語語語\x1b[3b", "X\x1b[2b"),
		snapshotFixture(t, "a repeat after an accented character repeats it", 10, 3,
			"aé\x1b[2b", "X"),
		snapshotFixture(t, "a repeat after an escape sequence repeats nothing", 20, 3,
			"ab\x1b[1m\x1b[3b", "X\x1b[2b\x1b[2bY"),
		snapshotFixture(t, "a character printed in insert mode shifts the rest of its row", 10, 3,
			"abcdef\x1b[4D\x1b[4hXY", "Z\x1b[4l!"),
		snapshotFixture(t, "a character printed in insert mode pushes a wide character halfway past the right edge", 8, 3,
			"abcdef日\x1b[1G\x1b[4hX", "\x1b[4lY"),
		snapshotFixture(t, "a wide character printed in insert mode shifts the rest of its row", 10, 3,
			"abcd\x1b[2D\x1b[4h日", "本\x1b[4l!"),
		snapshotFixture(t, "a repeat in insert mode shifts the rest of its row", 10, 3,
			"abcd\x1b[3D\x1b[4hx\x1b[2b", "\x1b[4lY"),
		snapshotFixture(t, "the sequence for left and right margins saves the cursor", 20, 3,
			"abc\x1b[?69h\x1b[3;8s", "X\x1b[2;1H\x1b[uY"),
		snapshotFixture(t, "a carriage return goes to the first column with the left and right margin mode on", 20, 3,
			"\x1b[?69h\x1b[3;8s\x1b[1;5Hab\r", "X"),
		snapshotFixture(t, "a skin tone modifier takes cells of its own", 20, 3, "ab👍🏽cd", "X"),
		snapshotFixture(t, "an emoji after a zero width joiner takes cells of its own", 20, 3, "ab👩\u200d💻cd", "X"),
		snapshotFixture(t, "a variation selector leaves its character one cell wide", 20, 3, "ab↔\ufe0fcd", "X"),
		snapshotFixture(t, "a flag takes two cells of one column", 20, 3, "ab🇯🇵cd", "X"),
		snapshotFixture(t, "a keycap stays one cell wide", 20, 3, "ab1\ufe0f\u20e3cd", "X"),
		snapshotFixture(t, "the vowel and the final consonant of a Hangul syllable join the consonant before them", 20, 3,
			"ab\u1112\u1161\u11abcd", "X"),
		snapshotFixture(t, "a skin tone modifier wraps on its own after an emoji that fills the last two columns", 10, 3,
			"12345678👍🏽x", "Y"),
		snapshotFixture(t, "a wide character does not fit after a character with a variation selector", 10, 3,
			"12345678↔\ufe0f日", "Y"),
		snapshotFixture(t, "with grapheme clusters, a skin tone shares the cells of its emoji", 20, 3,
			"\x1b[?2027hab👍🏽cd", "X👍🏽Y"),
		snapshotFixture(t, "with grapheme clusters, a zero width joiner sequence shares two cells", 20, 3,
			"\x1b[?2027hab👩\u200d💻cd", "X"),
		snapshotFixture(t, "with grapheme clusters, a variation selector widens its character", 20, 3,
			"\x1b[?2027hab↔\ufe0fcd", "X"),
		snapshotFixture(t, "with grapheme clusters, a flag shares two cells", 20, 3, "\x1b[?2027hab🇯🇵cd", "X"),
		snapshotFixture(t, "after grapheme clusters are turned off, each code point takes its own cells again", 20, 3,
			"\x1b[?2027h\x1b[?2027lab👍🏽cd", "X👍🏽Y"),
		snapshotFixture(t, "blanks printed in reverse video with a background keep the reverse video", 20, 3,
			"\x1b[7;44m   \x1b[0mx", "\r\nnext"),
		snapshotFixture(t, "the saved cursor and the pen survive", 30, 6,
			"\x1b[3;5H\x1b[4;35m\x1b7\x1b[1;1Hhome\x1b[0m", "\x1b8saved"),
		snapshotFixture(t, "a scroll region with origin mode", 30, 10,
			"top\x1b[3;7r\x1b[?6h\x1b[2;1Hin region", "\x1b[1;1Hfirst\x1bD\x1bD\x1bD\x1bD\x1bD\x1bDafter scrolling\x1b[r"),
		snapshotFixture(t, "erasing the screen erases the rows outside the scroll region", 20, 5,
			"one\r\ntwo\r\nthree\r\nfour\r\nfive\x1b[2;3r\x1b[2J", "\x1b[r\x1b[1;1Hx"),
		snapshotFixture(t, "line drawing characters keep their character set", 20, 4, "\x1b(0lqqk\r\n", "x  x\r\nmqqj\x1b(B ok"),
		snapshotFixture(t, "modes and keys carry over", 30, 4,
			"\x1b[?1h\x1b=\x1b[?2004h\x1b[?1004h\x1b[4h\x1b[?25l\x1b[5 q", "ab\x1b[1;1HX"),
		snapshotFixture(t, "a link stays a link", 40, 4, "see \x1b]8;;https://example.com/docs\x1b\\the docs\x1b]8;;\x1b\\ here", "\r\nnext"),
		// "✳" の UTF-8 の2バイト目は、C1 の ST と同じ 0x9C である。
		snapshotFixture(t, "a title with a character holding the byte of ST stays off the screen", 30, 4,
			"$ \x1b]0;✳ Claude Code\a", "ls\x1b]0;✳ pelican\x1b\\"),
		snapshotFixture(t, "a link keeps the characters of its URL", 40, 4,
			"see \x1b]8;;file://r100/srv/日本✳.txt\x1b\\the file\x1b]8;;\x1b\\ here", "\r\nnext"),
		snapshotFixture(t, "characters in DCS and APC strings stay off the screen", 30, 4,
			"a\x1bP1$r日本✳\x1b\\b\x1b_G日本✳\x1b\\c", "X"),
		snapshotFixture(t, "a character drops the sequence it comes in", 30, 4,
			"a\x1b[3日b\x1b日c\x1bP日d\x1b^日e", "X"),
		snapshotFixture(t, "wraparound off", 10, 4, "\x1b[?7l0123456789", "XYZ"),
		snapshotFixture(t, "rows scrolled with a background colour", 20, 4,
			"\x1b[44mone\r\ntwo\r\nthree\r\nfour\r\nfive\r\nsix", "\x1b[0m\r\nseven"),
		snapshotFixture(t, "a reset forgets the kitty keyboard flags", 20, 4, "\x1b[>5u\x1b[>1u\x1bcafter reset", "\r\nnext"),
		snapshotFixture(t, "a soft reset puts the modes and the pen back", 30, 4,
			"\x1b[?1h\x1b[4h\x1b[?2004h\x1b[>3u\x1b[31m\x1b[2;3r\x1b[!p", "plain\r\nlines\r\nscroll\r\nfreely"),
	}
}

func TestScreenSnapshotFixturesAreCurrent(t *testing.T) {
	var encoded bytes.Buffer
	encoder := json.NewEncoder(&encoded)
	encoder.SetEscapeHTML(false)
	encoder.SetIndent("", "  ")
	if err := encoder.Encode(screenSnapshotCases(t)); err != nil {
		t.Fatal(err)
	}
	if os.Getenv("SSHC_UPDATE_TESTDATA") == "1" {
		if err := os.WriteFile(screenSnapshotFixtures, encoded.Bytes(), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	stored, err := os.ReadFile(screenSnapshotFixtures)
	if err != nil || !bytes.Equal(stored, encoded.Bytes()) {
		t.Fatalf("%s is not what the engine writes now; run this test with SSHC_UPDATE_TESTDATA=1", screenSnapshotFixtures)
	}
}
