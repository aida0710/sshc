# sshc local copy

This directory is `github.com/charmbracelet/x/vt` v0.1.0 and keeps its MIT
license. sshc carries it as a local package because the engine has to write out
the whole state of a terminal (both screens, the cursors saved on each, the
scroll region, the modes, the character sets and the pen), and the upstream
package does not expose most of it.

The copy holds only what sshc reaches: `safe_emulator.go`, `damage.go` and
`buffer.go` are left out. The other upstream files are unchanged. sshc adds the
`sshc_*.go` files. `sshc_snapshot.go` has `NewSnapshotEmulator` and `Snapshot`,
and the handlers the engine needs that upstream lacks (DECSTR, the kitty
keyboard flags) or that upstream makes slow (a line feed that moves rows
instead of cells), and it keeps the cursors and the margins on the screen where
upstream lets output move them off and panics. `sshc_snapshot_test.go` checks
that the handlers that are only faster draw what upstream draws.

`sshc_print.go` prints characters, ASCII without a new string for each
character, and there sshc draws what upstream does not: upstream blanks a wide
character that does not fit in the last column, and after one that fills the
last two columns it does not wait to wrap, so the next character erases it.
sshc prints as xterm.js does: the character goes to the next row and leaves the
last column empty in the pen (a cell with no content, which the session log
does not take for a space: `TextLine.WrapGap`), or with wraparound off it is
left out. Every parser handler first puts out the character held back, so
upstream's handleGrapheme is never reached. A character printed over half of a
wide one leaves the other half blank in the pen, as xterm.js does (`putCell`):
upstream leaves it in the look of the character erased, and a wide character
printed over the left half of another leaves that one's right half as a cell of
width 0, which a snapshot does not write, so the rest of the row moves one
column left. In insert mode (IRM, CSI 4 h) a printed character first shifts the
rest of its row right by its width, as xterm.js does; upstream keeps the mode
and overwrites. A character that joins the one before it (a combining mark, a
zero width joiner) and comes in a later read than that character is added to
its cell, as xterm.js does until a control comes in between; upstream puts it
in a cell of width 0, which the next character overwrites.

`sshc_cell_width.go` counts the width of a character as the browser's terminal
does (`web/src/terminal/unicodeWidths.ts`). While grapheme cluster mode (2027)
is off, each code point has its own width, as wcwidth gives it to the program
that prints: a skin tone modifier and an emoji after a zero width joiner take
cells of their own, and a character of width 0 (a combining mark, VS16, a zero
width joiner) goes into the cell of the character before it without widening
it. While the mode is on, a cluster shares its cells. Upstream counts by
cluster whatever the mode, so on a row with an emoji sequence the columns, and
where the row wraps, differ from the browser's. The widths come from the table
the browser uses (`sshc_cell_width_table.gen.go`, written by
`scripts/unicode/generate-terminal-widths.py`). A snapshot writes the rows that
hold a cluster with the mode on and the others with it off, so the terminal
that takes it puts each character in the cells the emulator has. REP does not
keep the last character it repeats back for a combining mark, as upstream
does: xterm.js forgets the character before a REP too.

`sshc_wide_edge.go` takes ICH and DCH (CSI Ps @ and P): it moves wide
characters whole, where upstream's ICH blanks the copy it has just moved and
upstream's DCH blanks each wide character it moves, and like xterm.js it erases
what is left of a wide character only half moved or deleted. It also erases a
wide character that a narrower `Resize` leaves cut at the right edge: the
snapshot would write it in the last column, and the browser's terminal would
wrap it to the next row and, on the bottom row, scroll the screen. The
emulator for the session log keeps it, as text the program wrote. ICH and DCH
shift the row when the cursor is above or below the top and bottom margins too,
as xterm.js does; upstream does nothing there. Otherwise, on narrow characters,
they draw what upstream draws (`sshc_snapshot_test.go`).

A shorter `Resize` keeps the row of the cursor, as xterm.js does
(`scrollRowsOffToKeepTheCursorRow` in `sshc_snapshot.go`): the rows below the
cursor go first, and for the rest the rows above it scroll off the top, where
the emulator for the session log keeps them as lines that left the screen.
Upstream cuts the bottom rows, so the row of the cursor (a shell's prompt) is
lost and the output that follows lands on another row. xterm.js brings rows
back from its scrollback when the screen grows again; the emulator keeps none,
so it adds empty rows at the bottom.

A `Resize` to another width cuts the right of every row or adds empty columns,
as upstream does. For the rows that were on the screen, the emulator for the
session log keeps the width they were written at and the cells a narrower
screen cut (`sshc_resized_rows.go`). A line that leaves the screen has those
cells as its rest and counts its empty columns up to the width it was written
at (`TextLine.Width`), and the cells go back into the row when the screen is
made wider again. It does not put the rows on the screen wrapped again, as
xterm.js does. A shell draws its line again after a resize, starting as many
rows up as the line took before, and rows added in between would leave the old
ones above it. Once a program prints on a row, erases in it or shifts it, the
row has been drawn again at the new width and what was kept for it is dropped.
Sequences known to leave the rows alone (cursor movement, colours, modes) keep
it, and any other drops it for every row, so that cells never end up beside
another row's text.

`sshc_pending_wrap.go` ends the wait to wrap after the last column on IL, DL,
RI, DECRC, SCORC (CSI u, which upstream does not take: the cursor is not
restored), `?1048l` and `?1049l`, and `shiftCells` ends it on ICH and DCH, as
xterm.js does. Upstream keeps waiting, so the next character goes to the next
row, and after IL or RI it overwrites a character there. sshc ends the wait
after a narrow character in the last column too, where it differs from
upstream.

`sshc_erase.go` takes EL and ED (CSI K and J) where upstream erases other cells
than xterm.js. While waiting to wrap, EL 0 and ED 0 erase nothing on the
cursor's row and go on waiting: xterm.js keeps the cursor past the last column
then, and upstream erases the last column (the last character of a coloured
word that ends at the right edge, since programs such as grep send EL 0 after
each). ED 1 erases up to the cursor, where upstream erases the whole of the
cursor's row. A wide character that ECH, EL or ED erases half of is erased
whole in the background of the time, where upstream leaves the other half in
the look of the character.

`sshc_left_margin.go` takes IL, DL and CR. Upstream returns the cursor to the
left margin after IL and DL, and on CR in origin mode, by a call that counts
the row from the top margin again, so with a top margin below the first row
the cursor moves down by that many rows.

`sshc_screens.go` takes the modes that switch screens (47, 1047, 1049) and
origin mode (6) as xterm.js does. Entering the alternate screen keeps the
cursor where it was, with a wait to wrap, and fills the screen in the
background of the time; leaving it with 47 or 1047 keeps the alternate
screen's cursor; `?1049l` restores the saved cursor on the normal screen too;
setting or resetting origin mode moves the cursor to the origin. Upstream moves
the cursor to the top left on entering, clears in the default background,
gives the normal screen the cursor it had on leaving, does not take 47, and
leaves the cursor where it is on origin mode. It also leaves out the left and
right margin mode (69), which xterm.js does not have: the sequence that would
set the margins (CSI Pl ; Pr s) then saves the cursor, as in xterm.js. Upstream
sets the margins and moves the cursor to the top left.

`sshc_missing_controls.go` takes SCORC (CSI u), which restores the cursor as
DECRC does, and NEL (ESC E), neither of which upstream takes.

`sshc_utf8_input.go` decodes the output from UTF-8 before the parser reads it,
as the browser does (`web/src/terminal/output.ts`). Upstream's parser reads
bytes, and takes one inside a character for a C1 control: the second byte of
"✳" (E2 9C B3) ended the OSC of Claude Code's title "✳ Claude Code", and the
rest of the title was printed. A character in an OSC, DCS or APC string stays
in the string, and elsewhere inside a sequence it drops the sequence. The C1
controls do nothing, sent as bytes or as characters (U+0080 to U+009F): the
browser leaves the characters out, and a byte that is not UTF-8 becomes
U+FFFD.

Cases at the right edge that still differ from xterm.js include these:

- A character of width 0 that has no character before it to join (a combining
  mark right after an escape sequence) takes a cell of its own in xterm.js and
  moves the cursor one column. sshc puts it in a cell of width 0, which a
  snapshot does not write, and leaves the cursor where it is.
- While mode 2027 is on, sshc finds the clusters and their widths with
  `ansi.GraphemeWidth`, and the browser with its own table
  (`web/src/terminal/graphemeBreaks.ts`). They agree on the emoji sequences
  the fixtures hold; other clusters have not been compared.
- With wraparound off, xterm.js erases a wide character in the last two columns
  when a wide character that does not fit is printed on its right half at the
  start of a run of printed characters, and keeps it when that happens within a
  run. A run ends at an escape sequence and at the end of each piece of output
  the browser is given, so sshc does not follow this and always keeps the
  character.
- ICH on the right half of a wide character leaves that half, moved right, as a
  cell of width 0 in xterm.js, which a snapshot cannot write. sshc leaves a
  blank in the character's background there, which the WebGL renderer draws
  alike.
- ED 2 in xterm.js, with `scrollOnEraseInDisplay` as sshc sets it, scrolls the
  rows out as many times as there are rows down to the last one holding a
  character, and rows holding no character keep their background. A blank the
  program printed and a cell it erased are the same cell here, so sshc cannot
  count those rows; it erases the whole screen in the background of the time.
  With a scroll region smaller than the screen the browser erases in place too
  (`web/src/terminal/eraseInPlace.ts`).
- xterm.js keeps the row of a saved cursor by its place in the scrollback, so
  DECRC, SCORC, `?1048l` and `?1049l` restore to the row the text has scrolled
  to, until the scrollback is full; how full it is differs from one browser to
  the next. sshc restores to the same row of the screen.
- xterm.js saves origin mode, wraparound mode and the character sets with the
  cursor and restores them, and saves neither the cursor's visibility nor its
  shape. sshc saves the position, the pen, the link, the visibility and the
  shape, as upstream does.
- xterm.js wraps the rows again when the screen is made narrower or wider,
  except the line the cursor is on. sshc cuts the rows and adds empty columns,
  as upstream does, so a snapshot taken after a narrower `Resize` has lost the
  right of the rows that were longer.
- A snapshot does not bring back what the terminal's parser remembers of the
  character printed last. REP as the first thing after a checkpoint repeats
  nothing in the browser, where a browser that read all the output repeats the
  character.

`sshc_shown_screen.go` reads the screen shown as text.
`sshc_leaving_lines.go` has `NewLeavingLinesEmulator`, which keeps the lines
leaving the main screen (scrolled off its top, or erased) for the session log,
and reads output in pieces so that the scrollback, which drops its oldest line
when full, never fills. `sshc_repeat.go` takes REP (CSI Ps b), which upstream
prints as many times as asked, with no bound from the screen's size: it prints
no more than fills the screen and leaves the same screen, cursor and session
log. Like xterm.js it repeats only a character printed just before, of any
length: upstream repeats the last one-byte character printed, however long
ago, and no other. `sshc_bounded_counts.go` passes CHT, CBT and ECH (CSI Ps I, Z and X) to
upstream with their count held to the screen's width: upstream loops over the
count, and the parser bounds a count only to 31 bits.

Keep the other files equal to upstream v0.1.0 when updating them, and check
these files against the new internals. Check too that no upstream handler newly
loops over a count taken from the output (as REP does) without a bound from the
screen's size: the engine reads output while holding the session's lock.
`TestACountFarPastTheScreenIsReadAtOnce` tries every CSI final with the largest
count the parser passes.
