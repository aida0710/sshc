package vt

import (
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"

	uv "github.com/charmbracelet/ultraviolet"
)

// スナップショットのエミュレーターは、字の書き方、改行、画面の流し方、REP、回数の上限を自前で持つ（sshc_print.go、
// sshc_snapshot.go、sshc_repeat.go、sshc_bounded_counts.go）。同じ出力なら、上流のエミュレーターとまったく同じ画面に
// する。上流と違う画面にするのは、右端にかかる幅2の字、幅2の字を ICH・DCH でずらすときと画面を狭めて右半分を
// 切るとき（sshc_wide_edge.go）、右端で折り返しを待つ間の ICH・DCH・IL・DL・RI・カーソルの復元（sshc_pending_wrap.go）と
// EL 0・ED 0（sshc_erase.go）、字を書いて半分だけ残った幅2の字のマス（sshc_print.go の putCell）である。ここでは幅2の字を
// 右端にかけずに書き、RI と ?1049l と EL 0 は待たない位置で送る。画面の切り替えでのカーソルの引き継ぎと代替画面の
// 背景色（sshc_screens.go）も上流と違うので、?1049h の前にペンを戻し、?1049h と ?1049l のあとでカーソルとペンを
// 置き直す。幅1の字だけの出力は、マスの見た目まで比べる。
// 幅2の字を混ぜた出力は、どちらでも空いているマスの見た目を比べない（checkUpstreamScreenButForEmptyCells）。
// ICH・DCH は、幅1の字だけの出力で比べる（TestTheSnapshotEmulatorShiftsNarrowCharactersAsTheUpstreamOneDoes）。
func TestTheSnapshotEmulatorDrawsWhatTheUpstreamOneDraws(t *testing.T) {
	narrow := []func(*rand.Rand) string{
		func(r *rand.Rand) string { return strings.Repeat("word ", 1+r.IntN(12)) },
		func(*rand.Rand) string { return "\r\n" },
		func(*rand.Rand) string { return "\n" },
		func(*rand.Rand) string { return "\r" },
		func(*rand.Rand) string { return "\t" },
		func(*rand.Rand) string { return "\b" },
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[3%dm", r.IntN(8)) },
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[4%dm", r.IntN(8)) },
		func(*rand.Rand) string { return "\x1b[0m" },
		func(*rand.Rand) string { return "\x1b[1;4m" },
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[%d;%dH", 1+r.IntN(12), 1+r.IntN(30)) },
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[%d;%dH\x1b[K", 1+r.IntN(12), 1+r.IntN(30)) },
		func(*rand.Rand) string { return "\x1b[2J" },
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[%d;%dr", 1+r.IntN(5), 6+r.IntN(6)) },
		func(*rand.Rand) string { return "\x1b[r" },
		func(*rand.Rand) string { return "\x1b[?7l" },
		func(*rand.Rand) string { return "\x1b[?7h" },
		func(*rand.Rand) string { return "\x1b(0lqqk\x1b(B" },
		func(*rand.Rand) string { return "é" },
		func(*rand.Rand) string { return "\x1bD" },
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[%d;%dH\x1bM", 1+r.IntN(12), 1+r.IntN(30)) },
		func(*rand.Rand) string { return "\x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\" },
		func(r *rand.Rand) string {
			return fmt.Sprintf("\x1b[0m\x1b[?1049h\x1b[%d;%dH", 1+r.IntN(12), 1+r.IntN(30))
		},
		func(r *rand.Rand) string {
			return fmt.Sprintf("\x1b[%d;%dH\x1b[?1049l\x1b[0m\x1b[%d;%dH", 1+r.IntN(12), 1+r.IntN(30), 1+r.IntN(12), 1+r.IntN(30))
		},
		func(*rand.Rand) string { return "\x1b[20h" },
		func(*rand.Rand) string { return "\x1b[20l" },
		// 回数は、画面（30x12）の幅やマス目より少ないものも多いものも試す。
		// REP は、すぐ前に書いた字だけをくり返す（sshc_repeat_test.go）。上流は制御のあとでもくり返すので、字に続けて送る。
		func(r *rand.Rand) string { return fmt.Sprintf("x\x1b[%db", r.IntN(1000)) },
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[%dI", r.IntN(100)) },
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[%dZ", r.IntN(100)) },
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[%dX", r.IntN(100)) },
		func(*rand.Rand) string { return "\x1b[3g\x1bH" },
	}
	wide := []func(*rand.Rand) string{
		// 幅2の字は、右端にかからない桁に書く。右端では、上流と違って xterm.js と同じに書く（sshc_print_test.go）。
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[%d;%dH日本語", 1+r.IntN(12), 1+r.IntN(24)) },
		// 最後の桁の字のあとで折り返しを待つ幅2の字は、上流と同じに次の行の頭に書く。折り返しを切っていると、
		// 右端に入らない幅2の字になるので、折り返しを有効にしてから書く。
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[?7h\x1b[%d;30Hx日", 1+r.IntN(12)) },
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[%d;%dH🎉!", 1+r.IntN(12), 1+r.IntN(27)) },
	}
	for name, test := range map[string]struct {
		pieces []func(*rand.Rand) string
		check  func(*testing.T, *SnapshotEmulator, *Emulator, string)
	}{
		"narrow characters":   {pieces: narrow, check: checkUpstreamScreen},
		"wide characters too": {pieces: slices.Concat(narrow, wide), check: checkUpstreamScreenButForEmptyCells},
	} {
		t.Run(name, func(t *testing.T) {
			random := rand.New(rand.NewPCG(7, 11))
			for round := range 300 {
				var output strings.Builder
				for range 40 + random.IntN(80) {
					output.WriteString(test.pieces[random.IntN(len(test.pieces))](random))
				}
				upstream := NewEmulator(30, 12)
				snapshot := NewSnapshotEmulator(30, 12)
				_, _ = upstream.WriteString(output.String())
				_, _ = snapshot.WriteString(output.String())
				test.check(t, snapshot, upstream, fmt.Sprintf("round %d: output %q", round, output.String()))
			}
		})
	}
}

// 幅1の字だけなら、ICH・DCH（sshc_wide_edge.go）も上流と同じ画面にする。左右の余白（DECSLRM）、背景色のペン、
// 代替画面、折り返しの切り替え、REP、ECH と混ぜる。右端で折り返しを待つ間の ICH・DCH・IL・DL・RI・カーソルの復元は、
// xterm.js にそろえて上流と違う（sshc_pending_wrap_test.go）ので、どれもカーソルを動かしてから送る。上下の余白の外の
// ICH・DCH も、xterm.js にそろえて上流と違う（sshc_wide_edge_test.go）ので、上下の余白は置かない。画面の切り替えでの
// カーソルの引き継ぎと代替画面の背景色も違う（sshc_screens_test.go）ので、?1049h の前にペンを戻し、?1049h と ?1049l の
// あとでカーソルとペンを置き直す。上流は余白が画面の外だと panic するので、左右の余白は画面の中に置く。
func TestTheSnapshotEmulatorShiftsNarrowCharactersAsTheUpstreamOneDoes(t *testing.T) {
	const width, height = 30, 12
	// 1桁目と最後の桁も選ぶ。ICH・DCH は、そこで余白や行の端に接する。
	moveCursor := func(r *rand.Rand) string { return fmt.Sprintf("\x1b[%d;%dH", 1+r.IntN(height), 1+r.IntN(width)) }
	pieces := []func(*rand.Rand) string{
		func(r *rand.Rand) string { return strings.Repeat("word ", 1+r.IntN(12)) },
		func(*rand.Rand) string { return "\r\n" },
		func(*rand.Rand) string { return "\r" },
		func(*rand.Rand) string { return "\b" },
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[4%dm", r.IntN(8)) },
		func(*rand.Rand) string { return "\x1b[0m" },
		func(r *rand.Rand) string { return moveCursor(r) + fmt.Sprintf("\x1b[%d@", r.IntN(width+10)) },
		func(r *rand.Rand) string { return moveCursor(r) + fmt.Sprintf("\x1b[%dP", r.IntN(width+10)) },
		func(r *rand.Rand) string { return moveCursor(r) + fmt.Sprintf("\x1b[%dL", r.IntN(4)) },
		func(r *rand.Rand) string { return moveCursor(r) + fmt.Sprintf("\x1b[%dM", r.IntN(4)) },
		func(r *rand.Rand) string { return moveCursor(r) + "\x1bM" },
		func(*rand.Rand) string { return "\x1b7" },
		func(r *rand.Rand) string { return moveCursor(r) + "\x1b8" },
		func(*rand.Rand) string { return "\x1b[?69h" },
		func(*rand.Rand) string { return "\x1b[?69l" },
		func(r *rand.Rand) string {
			return fmt.Sprintf("\x1b[%d;%ds", 1+r.IntN(width/2), width/2+1+r.IntN(width/2))
		},
		func(r *rand.Rand) string { return "\x1b[0m\x1b[?1049h" + moveCursor(r) },
		func(r *rand.Rand) string { return moveCursor(r) + "\x1b[?1049l\x1b[0m" + moveCursor(r) },
		func(*rand.Rand) string { return "\x1b[?7l" },
		func(*rand.Rand) string { return "\x1b[?7h" },
		func(r *rand.Rand) string { return fmt.Sprintf("x\x1b[%db", r.IntN(50)) },
		func(r *rand.Rand) string { return fmt.Sprintf("\x1b[%dX", r.IntN(width+10)) },
	}
	random := rand.New(rand.NewPCG(3, 5))
	for round := range 300 {
		var output strings.Builder
		for range 40 + random.IntN(80) {
			output.WriteString(pieces[random.IntN(len(pieces))](random))
		}
		upstream := NewEmulator(width, height)
		snapshot := NewSnapshotEmulator(width, height)
		_, _ = upstream.WriteString(output.String())
		_, _ = snapshot.WriteString(output.String())
		checkUpstreamScreen(t, snapshot, upstream, fmt.Sprintf("round %d: output %q", round, output.String()))
	}
}

// checkUpstreamScreen は、スナップショットのエミュレーターが、上流のエミュレーターと同じ画面とカーソル、同じ折り返しの
// 待ちを持つことを確かめる。
func checkUpstreamScreen(t *testing.T, snapshot *SnapshotEmulator, upstream *Emulator, after string) {
	t.Helper()
	if got, want := snapshot.Render(), upstream.Render(); got != want {
		t.Fatalf("%s\ndraws\n%s\nwant\n%s", after, got, want)
	}
	if got, want := snapshot.CursorPosition(), upstream.CursorPosition(); got != want || snapshot.atPhantom != upstream.atPhantom {
		t.Fatalf("%s leaves the cursor at %v (phantom %v), want %v (phantom %v)", after, got, snapshot.atPhantom, want, upstream.atPhantom)
	}
}

// checkUpstreamScreenButForEmptyCells は、checkUpstreamScreen と同じことを確かめるが、どちらでも空いているマスの見た目は
// 比べない。字を書いて半分だけ残った幅2の字のマスを、スナップショットのエミュレーターは書いたときのペンの空白にし、
// 上流は消えた字の見た目の空白か、字の無い幅0のマスにする。
func checkUpstreamScreenButForEmptyCells(t *testing.T, snapshot *SnapshotEmulator, upstream *Emulator, after string) {
	t.Helper()
	empty := func(cell *uv.Cell) bool {
		return cell == nil || cell.IsZero() || (cell.Content == " " && cell.Width == 1)
	}
	for y := range snapshot.Height() {
		for x := range snapshot.Width() {
			got, want := snapshot.CellAt(x, y), upstream.CellAt(x, y)
			if empty(got) && empty(want) {
				continue
			}
			if got == nil || !got.Equal(want) {
				t.Fatalf("%s\ndraws %+v at (%d, %d), want %+v", after, got, x, y, want)
			}
		}
	}
	if got, want := snapshot.CursorPosition(), upstream.CursorPosition(); got != want || snapshot.atPhantom != upstream.atPhantom {
		t.Fatalf("%s leaves the cursor at %v (phantom %v), want %v (phantom %v)", after, got, snapshot.atPhantom, want, upstream.atPhantom)
	}
}

// An inline image is a control string far longer than the emulator keeps of one: the emulator stays inside it to
// its end, and none of it shows as text.
func TestALongControlStringIsReadToItsEnd(t *testing.T) {
	emulator := NewSnapshotEmulator(40, 10)
	image := strings.Repeat("A", 100<<10)
	_, _ = emulator.WriteString("\x1b]1337;File=inline=1:" + image[:len(image)/2])
	if emulator.AtGround() {
		t.Fatal("the emulator left the image halfway through")
	}
	_, _ = emulator.WriteString(image[len(image)/2:] + "\aafter")
	if !emulator.AtGround() || strings.TrimSpace(emulator.String()) != "after" {
		t.Fatalf("after the image the screen shows %q", emulator.String())
	}
}

// A program's output is not checked by anyone before the emulator reads it, and the emulator runs in the engine: a
// panic here takes every session down.
func TestOutputThatPointsOffTheScreenStaysOnIt(t *testing.T) {
	const width, height = 80, 24
	tests := map[string]struct {
		before string
		// shrink makes the terminal smaller after before, as a person does while a program writes.
		shrink bool
		after  string
	}{
		"a scroll region past the bottom, then line feeds": {
			before: "\x1b[1;30r\x1b[24;1Hab\r\n\r\ncd\r\n\r\nef",
		},
		"a scroll region past the bottom, then the cursor moved down": {
			before: "\x1b[1;30r\x1b[24;1H\x1b[5Bhello",
		},
		"a scroll region past the bottom, then inserted lines": {
			before: "\x1b[1;30r\x1b[24;1H\x1b[3Lhello",
		},
		"margins past the right, then inserted lines": {
			before: "\x1b[?69h\x1b[1;90s\x1b[1;1H\x1b[3Lhello",
		},
		"leaving the alternate screen after the terminal got smaller": {
			before: "\x1b[24;1Hhello\x1b[?1049h",
			shrink: true,
			after:  "\x1b[?1049lhello\r\nworld",
		},
		"restoring a cursor saved before the terminal got smaller": {
			before: "\x1b[24;80H\x1b7",
			shrink: true,
			after:  "\x1b8hello\r\nworld",
		},
		"a saved cursor taken back on the alternate screen after the terminal got smaller": {
			before: "\x1b[?1049h\x1b[24;80H\x1b7\x1b[?1049l",
			shrink: true,
			after:  "\x1b[?1049h\x1b8hello\r\nworld",
		},
	}
	for name, test := range tests {
		t.Run(name, func(t *testing.T) {
			emulator := NewSnapshotEmulator(width, height)
			_, _ = emulator.WriteString(test.before)
			if test.shrink {
				emulator.Resize(width/2, height/2)
			}
			_, _ = emulator.WriteString(test.after)
			if position := emulator.CursorPosition(); position.Y >= emulator.Height() || position.X >= emulator.Width() {
				t.Fatalf("cursor at %v on a screen of %dx%d", position, emulator.Width(), emulator.Height())
			}
			_ = emulator.Snapshot()
		})
	}
}

func TestAScrollRegionPastTheBottomScrollsTheWholeScreen(t *testing.T) {
	emulator := NewSnapshotEmulator(4, 2)
	_, _ = emulator.WriteString("\x1b[1;30rab\r\ncd\r\nef")
	if got := emulator.Render(); !strings.Contains(got, "cd") || !strings.Contains(got, "ef") || strings.Contains(got, "ab") {
		t.Fatalf("screen is %q, want cd and ef", got)
	}
}

// randomTerminalOutput is text and sequences chosen to move the cursor and the margins around, with numbers larger
// than the screen.
func randomTerminalOutput(random *rand.Rand) string {
	const finals = "ABCDEFGHJKLMPSTXZ@`abdefhlmnrstu"
	modes := []int{6, 7, 25, 47, 69, 1047, 1048, 1049}
	escapes := []string{"\x1b7", "\x1b8", "\x1bD", "\x1bE", "\x1bM", "\x1b[!p", "\x1bc", "\x1b(0", "\x1b(B", "\t", "\b", "\x1b#8"}
	var output strings.Builder
	for range 60 {
		switch random.IntN(6) {
		case 0:
			output.WriteString("hello 案 ❯")
		case 1:
			output.WriteString("\r\n")
		case 2:
			fmt.Fprintf(&output, "\x1b[%d;%d%c", random.IntN(120), random.IntN(120), finals[random.IntN(len(finals))])
		case 3:
			fmt.Fprintf(&output, "\x1b[%d%c", random.IntN(120), finals[random.IntN(len(finals))])
		case 4:
			fmt.Fprintf(&output, "\x1b[?%d%c", modes[random.IntN(len(modes))], "hl"[random.IntN(2)])
		case 5:
			output.WriteString(escapes[random.IntN(len(escapes))])
		}
	}
	return output.String()
}

func TestRandomOutputAtRandomSizesReadsWithoutAPanic(t *testing.T) {
	const runs, writesPerRun = 300, 8
	for seed := range runs {
		random := rand.New(rand.NewPCG(uint64(seed), 0))
		emulator := NewSnapshotEmulator(1+random.IntN(100), 1+random.IntN(40))
		for write := range writesPerRun {
			_, _ = emulator.WriteString(randomTerminalOutput(random))
			if random.IntN(3) == 0 {
				emulator.Resize(1+random.IntN(100), 1+random.IntN(40))
			}
			checkNoWideCellPastTheRightEdge(t, emulator, fmt.Sprintf("seed %d, write %d", seed, write))
			_ = emulator.Snapshot()
		}
	}
}

// checkNoWideCellPastTheRightEdge は、どちらの画面のどの行も、最後の桁に幅2の字の左半分を持たないことを確かめる。
// スナップショットがその字を書くと、ブラウザのターミナルは次の行へ折り返し、下の行なら画面を流す。
func checkNoWideCellPastTheRightEdge(t *testing.T, emulator *SnapshotEmulator, after string) {
	t.Helper()
	for index := range emulator.scrs {
		for y, row := range emulator.scrs[index].buf.Lines {
			if last := len(row) - 1; last >= 0 && row[last].Width > 1 {
				t.Fatalf("after %s, row %d of screen %d ends in the left half of %q", after, y, index, row[last].Content)
			}
		}
	}
}

// 原点モード（?6h）のまま右端で折り返しを待っている画面も、スナップショットから同じ状態に戻る。xterm.js は、原点
// モードを設定するとカーソルを原点へ動かして待ちをやめるので、スナップショットは、待ちを戻す字を書く前にモードを
// 設定する。
func TestASnapshotRestoresTheWaitToWrapInOriginMode(t *testing.T) {
	for name, output := range map[string]string{
		"after a narrow character": "\x1b[?6h\x1b[2;3r\x1b[1;1Haaaaaaaaaa",
		"after a wide character":   "\x1b[?6h\x1b[2;3r\x1b[1;1Haaaaaaaa日",
	} {
		t.Run(name, func(t *testing.T) {
			whole := NewSnapshotEmulator(10, 3)
			writeAll(t, whole, output)
			restored := NewSnapshotEmulator(10, 3)
			writeAll(t, restored, whole.Snapshot())
			// 待っていれば、次の字は次の行の頭に書かれる。
			writeAll(t, whole, "x")
			writeAll(t, restored, "x")
			x, y := whole.scr.CursorPosition()
			checkScreen(t, restored, shownScreen{rows: shownRows(whole), cursorX: x, cursorY: y})
		})
	}
}

// 背景色のほかの見た目（反転など）も持つ空白は、プログラムが書いた空白なので、スナップショットは空白として書く。
// 背景色で消したマスとして書くと、消したマスが持つのは背景色だけなので、反転が消える。
func TestASnapshotKeepsTheLookOfBlanksPrintedInMoreThanABackground(t *testing.T) {
	whole := NewSnapshotEmulator(20, 2)
	writeAll(t, whole, "\x1b[7;44m   \x1b[0mx")
	restored := NewSnapshotEmulator(20, 2)
	writeAll(t, restored, whole.Snapshot())
	for column := range 3 {
		if got, want := restored.CellAt(column, 0), whole.CellAt(column, 0); got == nil || !got.Equal(want) {
			t.Fatalf("column %d comes back as %+v, want %+v", column, got, want)
		}
	}
}
