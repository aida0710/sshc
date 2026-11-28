package sessionlog

import (
	"bufio"
	"fmt"
	"os"
	"strings"
	"sync"
	"time"

	"sshc/internal/privatefile"
	"sshc/internal/terminal"
	"sshc/third_party/vt"
)

// MaxFileBytes bounds one session's log. A program that prints without end must not fill the disk; the log says
// where it stopped.
const MaxFileBytes = 100 << 20

// maxPendingBytes bounds the output waiting to be written. Writing follows the terminal, so it falls behind only when
// a program prints faster than the disk takes it; what does not fit is left out, and the log says so.
const maxPendingBytes = 8 << 20

const (
	stoppedAtLimitNote = "ログが上限（100MiB）に達したため、以降の出力は記録しません。"
	droppedOutputNote  = "出力が速すぎたため、一部の出力をログに記録できませんでした。"
	// repeatedLineNote は、画面より長い REP が同じ行を何度も流したとき、その行のあとに書く（vt.LeftLine）。
	repeatedLineNote = "上と同じ行が、さらに%d行続きました。"
)

// Log is the log of one session: the lines its terminal showed, as text, in a file of its own. Lines are written once
// they leave the screen (scrolled off, or erased), so a program that redraws its rows leaves only what it drew last;
// a full-screen program leaves nothing. The rest of the screen is written when the log closes. Its methods do not
// wait for the disk: what they hand over is written in order by the log's own goroutine.
type Log struct {
	mutex        sync.Mutex
	pending      []entry
	pendingBytes int
	// dropped is set while output was left out, so the log says so once.
	dropped bool
	closed  bool
	wake    chan struct{}
	done    chan struct{}
}

type entry struct {
	output  []byte
	size    *terminal.Size
	note    string
	secrets []string
}

// FileName is the name of the log of a session to name, started at started, whose ID is id: the name, the time it
// started, and the start of its ID, so two sessions started together keep separate logs.
func FileName(name, id string, started time.Time) string {
	short := id
	if len(short) > 8 {
		short = short[:8]
	}
	return safeFileName(name) + "-" + started.Format("20060102-150405") + "-" + safeFileName(short) + ".log"
}

// safeFileName keeps the characters every system takes in a file name, and stands _ for the others (/, :, spaces).
func safeFileName(name string) string {
	var built strings.Builder
	for _, character := range name {
		switch {
		case character >= 'a' && character <= 'z', character >= 'A' && character <= 'Z', character >= '0' && character <= '9',
			character == '.', character == '-', character == '_', character == '@':
			built.WriteRune(character)
		default:
			built.WriteRune('_')
		}
		if built.Len() >= 64 {
			break
		}
	}
	if built.Len() == 0 {
		return "session"
	}
	return built.String()
}

// Open creates the log file at path, and the folders on the way, readable only by their owner, and starts writing it
// for a terminal of size.
func Open(path string, size terminal.Size) (*Log, error) {
	file, err := privatefile.OpenAppend(path)
	if err != nil {
		return nil, err
	}
	log := &Log{wake: make(chan struct{}, 1), done: make(chan struct{})}
	go log.write(file, size)
	return log, nil
}

// Write hands over output the terminal showed.
func (l *Log) Write(output []byte) {
	l.mutex.Lock()
	defer l.mutex.Unlock()
	if l.closed {
		return
	}
	if l.pendingBytes+len(output) > maxPendingBytes {
		l.dropped = true
		return
	}
	if l.dropped {
		l.pending = append(l.pending, entry{note: droppedOutputNote})
		l.dropped = false
	}
	l.pendingBytes += len(output)
	l.pending = append(l.pending, entry{output: append([]byte(nil), output...)})
	l.signal()
}

// Resize follows the terminal's new size, which decides where lines wrap.
func (l *Log) Resize(size terminal.Size) {
	l.add(entry{size: &size})
}

// Note writes an [sshc] line that says when something happened to the session (connected, disconnected).
func (l *Log) Note(text string) {
	l.add(entry{note: text})
}

// Hide keeps secrets out of the lines written from now on, for the values sshc types into the shell (snippet secrets)
// that the shell may echo back.
func (l *Log) Hide(secrets []string) {
	// 値の無い entry は [sshc] の行として書かれるので、伏せる値が無ければ何も預けない。
	if len(secrets) == 0 {
		return
	}
	l.add(entry{secrets: append([]string(nil), secrets...)})
}

// Close writes what is still on the screen and closes the file, once what was handed over is written.
func (l *Log) Close() {
	l.mutex.Lock()
	if l.closed {
		l.mutex.Unlock()
		<-l.done
		return
	}
	l.closed = true
	l.signal()
	l.mutex.Unlock()
	<-l.done
}

func (l *Log) add(item entry) {
	l.mutex.Lock()
	defer l.mutex.Unlock()
	if !l.closed {
		l.pending = append(l.pending, item)
		l.signal()
	}
}

func (l *Log) signal() {
	select {
	case l.wake <- struct{}{}:
	default:
	}
}

// take hands the writer what is waiting, and whether the log is closing with nothing more to come.
func (l *Log) take() ([]entry, bool) {
	l.mutex.Lock()
	defer l.mutex.Unlock()
	taken := l.pending
	l.pending = nil
	l.pendingBytes = 0
	return taken, l.closed
}

// write is the log's goroutine: it follows the output on a screen of its own and writes the lines that leave it.
func (l *Log) write(file *os.File, size terminal.Size) {
	defer close(l.done)
	lines := lineWriter{file: file, buffered: bufio.NewWriter(file), now: time.Now}
	screen := vt.NewLeavingLinesEmulator(int(size.Cols), int(size.Rows))
	for {
		<-l.wake
		taken, closing := l.take()
		for _, item := range taken {
			switch {
			case item.output != nil:
				_, _ = screen.Write(item.output)
				lines.writeLeftLines(screen.TakeLeftLines(), screen.Width())
			case item.size != nil:
				screen.Resize(int(item.size.Cols), int(item.size.Rows))
				lines.writeLeftLines(screen.TakeLeftLines(), screen.Width())
			case item.secrets != nil:
				lines.redactor.addSecrets(item.secrets)
			default:
				lines.addNote(item.note, screen.MainScreenRowsWithText())
			}
		}
		lines.flush()
		if closing {
			lines.writeLines(screen.MainScreenLines(), screen.Width())
			lines.writeHeldLines()
			lines.writeWaitingNotes()
			lines.close()
			return
		}
	}
}

// lineWriter writes the log's lines to its file, until it is full.
type lineWriter struct {
	file     *os.File
	buffered *bufio.Writer
	now      func() time.Time
	redactor lineRedactor
	written  int
	full     bool
	// notes wait, in order, for the lines that were on the screen when they were made: a line is written when it
	// leaves the screen, and a note must come after what was shown before it.
	notes []waitingNote
}

type waitingNote struct {
	line string
	// before is how many more lines leave the screen before the note is written.
	before int
}

// writeLines は、width 桁の画面にあった行 lines を、シークレットを伏せて書く。値が折り返しをまたぐことがあるので、
// 行は続きの行が来るまで lineRedactor に留まることがある。
func (w *lineWriter) writeLines(lines []vt.TextLine, width int) {
	for _, line := range lines {
		w.writeShownLine(line, width)
	}
}

// writeLeftLines は、width 桁の画面から流れた行を書く。同じ行がさらに続いたら（画面より長い REP）、その行は1行
// だけ書き、続いた行の数を書く。続いた行は最初の行と同じなので、lineRedactor には最初の行だけを渡しても、
// 最後の続いた行から次の行へまたぐ値は見つかる。
func (w *lineWriter) writeLeftLines(left []vt.LeftLine, width int) {
	for _, line := range left {
		w.writeShownLine(line.TextLine, width)
		if line.Repeats > 0 {
			w.writeReleased(w.redactor.addNote(w.noteLine(fmt.Sprintf(repeatedLineNote, line.Repeats))))
			w.linesLeft(line.Repeats)
		}
	}
}

// writeShownLine は、width 桁の画面に出た1行を、シークレットを伏せて書く。
func (w *lineWriter) writeShownLine(line vt.TextLine, width int) {
	w.writeReleased(w.redactor.add(line, width))
	w.linesLeft(1)
}

// linesLeft は、count 行が画面から流れたことを、待っている知らせに伝え、待ち終えた知らせを書く。
func (w *lineWriter) linesLeft(count int) {
	for index := range w.notes {
		w.notes[index].before -= count
	}
	for len(w.notes) > 0 && w.notes[0].before <= 0 {
		w.writeReleased(w.redactor.addNote(w.notes[0].line))
		w.notes = w.notes[1:]
	}
}

// writeHeldLines は、lineRedactor に留まっている行を書く。ログを閉じるときに、あとから来る行はもう無い。
func (w *lineWriter) writeHeldLines() {
	w.writeReleased(w.redactor.releaseAll())
}

// writeReleased は、lineRedactor が伏せ終えて返した行と、そのあいだの [sshc] の行を書く。
func (w *lineWriter) writeReleased(lines []string) {
	for _, line := range lines {
		w.writeLine(line)
	}
}

// addNote writes an [sshc] line stamped now, once the onScreen rows of text shown before it have left the screen.
func (w *lineWriter) addNote(text string, onScreen int) {
	line := w.noteLine(text)
	if onScreen <= 0 && len(w.notes) == 0 {
		w.writeReleased(w.redactor.addNote(line))
		return
	}
	w.notes = append(w.notes, waitingNote{line: line, before: onScreen})
}

// noteLine は、知らせの文 text を、今の時刻を付けた [sshc] の行にする。
func (w *lineWriter) noteLine(text string) string {
	return "[sshc] " + w.now().Format("2006-01-02 15:04:05") + " " + text
}

// writeWaitingNotes writes the notes still waiting, as the log closes with nothing more to leave the screen.
func (w *lineWriter) writeWaitingNotes() {
	for _, note := range w.notes {
		w.writeLine(note.line)
	}
	w.notes = nil
}

func (w *lineWriter) writeLine(text string) {
	if w.full {
		return
	}
	if w.written+len(text)+1 > MaxFileBytes {
		w.full = true
		_, _ = w.buffered.WriteString("[sshc] " + stoppedAtLimitNote + "\n")
		return
	}
	n, _ := w.buffered.WriteString(text + "\n")
	w.written += n
}

func (w *lineWriter) flush() { _ = w.buffered.Flush() }

func (w *lineWriter) close() {
	w.flush()
	_ = w.file.Close()
}
