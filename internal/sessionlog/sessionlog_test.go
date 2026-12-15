package sessionlog

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/charmbracelet/x/ansi"

	"sshc/internal/terminal"
)

func TestEverySessionKeepsALogUntilARuleLeavesItOut(t *testing.T) {
	rules, err := CompileRules(`
# Production hosts print secrets in their banners.
prod-*
!prod-web
@local
`)
	if err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string]bool{
		"bastion": true, "prod-db": false, "PROD-DB": false, "prod-web": true, LocalShellName: false,
	} {
		if got := rules.Keeps(name); got != want {
			t.Errorf("Keeps(%q) = %v, want %v", name, got, want)
		}
	}
	if empty, _ := CompileRules(""); !empty.Keeps("anything") {
		t.Fatal("with no rule, a session keeps no log")
	}
}

func TestAPatternThatIsNotOneIsRefused(t *testing.T) {
	for _, text := range []string{"[web", "!", strings.Repeat("x", MaxRulesBytes+1), "web\x00"} {
		if _, err := CompileRules(text); err == nil {
			t.Errorf("CompileRules(%q) succeeded", text)
		}
	}
	rules, err := CompileRules(`\#hash` + "\n" + `\!bang`)
	if err != nil || rules.Keeps("#hash") || rules.Keeps("!bang") {
		t.Fatalf("an escaped # or ! is a pattern: %v", err)
	}
}

func TestTheDefaultFolderIsWhereTheSystemKeepsLogsOutsideSSH(t *testing.T) {
	none := func(string) string { return "" }
	for goos, want := range map[string]string{
		"linux":   "/home/aida/.local/state/sshc/session-logs",
		"freebsd": "/home/aida/.local/state/sshc/session-logs",
		"darwin":  "/home/aida/Library/Logs/sshc/sessions",
	} {
		if got, err := DefaultDirectory(goos, "/home/aida", none); err != nil || got != filepath.FromSlash(want) {
			t.Errorf("DefaultDirectory(%s) = %q, %v; want %q", goos, got, err, want)
		}
	}
	// XDG_STATE_HOME counts only when it is absolute, which on this system is a path of its own form.
	stateHome := t.TempDir()
	state := func(name string) string {
		if name == "XDG_STATE_HOME" {
			return stateHome
		}
		return ""
	}
	if got, _ := DefaultDirectory("linux", "/home/aida", state); got != filepath.Join(stateHome, "sshc", "session-logs") {
		t.Errorf("with XDG_STATE_HOME, DefaultDirectory = %q", got)
	}
	if _, err := Directory("", "android", "/data/user/0/app", none); err != ErrUnsupported {
		t.Errorf("Directory on Android = %v, want ErrUnsupported", err)
	}
	if got, err := Directory("~/logs", "linux", "/home/aida", none); err != nil || got != filepath.FromSlash("/home/aida/logs") {
		t.Errorf("Directory(~/logs) = %q, %v", got, err)
	}
	if _, err := Directory("logs", "linux", "/home/aida", none); err == nil {
		t.Error("a relative folder was taken")
	}
}

func TestALogFileNameNamesTheSessionAndWhenItStartedWithNothingASystemRefuses(t *testing.T) {
	started := time.Date(2026, 11, 8, 10, 15, 2, 0, time.Local)
	if got := FileName("web-01", "0123456789abcdef", started); got != "web-01-20261108-101502-01234567.log" {
		t.Errorf("FileName = %q", got)
	}
	if got := FileName("ops@db:2222", "abc", started); got != "ops@db_2222-20261108-101502-abc.log" {
		t.Errorf("FileName for a destination = %q", got)
	}
}

func readLog(t *testing.T, write func(*Log)) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "logs", "web.log")
	log, err := Open(path, terminal.Size{Cols: 40, Rows: 3})
	if err != nil {
		t.Fatal(err)
	}
	write(log)
	log.Close()
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(contents)
}

func TestALogHoldsTheLinesTheTerminalShowedAndWhatIsStillOnTheScreen(t *testing.T) {
	got := readLog(t, func(log *Log) {
		log.Note("web に接続しました")
		log.Write([]byte("\x1b[32maida@web\x1b[0m:~$ ls\r\na.txt\r\nb.txt\r\n"))
		log.Write([]byte("aida@web:~$ "))
	})
	lines := strings.Split(strings.TrimSuffix(got, "\n"), "\n")
	if len(lines) != 5 || !strings.HasPrefix(lines[0], "[sshc] ") || !strings.HasSuffix(lines[0], " web に接続しました") {
		t.Fatalf("log = %q", got)
	}
	if want := []string{"aida@web:~$ ls", "a.txt", "b.txt", "aida@web:~$"}; strings.Join(lines[1:], "|") != strings.Join(want, "|") {
		t.Fatalf("lines = %q, want %q", lines[1:], want)
	}
}

func TestASecretTheShellEchoesIsHiddenInTheLog(t *testing.T) {
	got := readLog(t, func(log *Log) {
		log.Hide([]string{"s3cret-token"})
		log.Write([]byte("$ deploy --token=s3cret-token\r\n"))
	})
	if strings.Contains(got, "s3cret-token") || !strings.Contains(got, "deploy --token=[secret]") {
		t.Fatalf("log = %q", got)
	}
}

// checkLogLines は、ログ log の、[sshc] の行を除いた行が want であることを確かめる。
func checkLogLines(t *testing.T, log string, want []string) {
	t.Helper()
	var lines []string
	for _, line := range strings.Split(strings.TrimSuffix(log, "\n"), "\n") {
		if !strings.HasPrefix(line, "[sshc] ") {
			lines = append(lines, line)
		}
	}
	if !slices.Equal(lines, want) {
		t.Fatalf("lines = %q, want %q", lines, want)
	}
}

func TestASecretWrappedAtTheRightEdgeIsHiddenOnBothRows(t *testing.T) {
	// readLog のターミナルは 40 桁。"--token=" までが 28 字なので、値は 12 字目のあとで折り返す。
	const secret = "Zq7-hunter2-Kx9"
	command := "$ deploy --env r100 --token=" + secret
	for name, test := range map[string]struct {
		writes []string
		want   []string
	}{
		"both rows still on the screen when the log closes": {
			writes: []string{command + "\r\n"},
			want:   []string{"$ deploy --env r100 --token=[secret]", "[secret]"},
		},
		"the rows scroll off one at a time": {
			writes: []string{command + "\r\n", "one\r\n", "two\r\n", "three\r\n", "four\r\n"},
			want:   []string{"$ deploy --env r100 --token=[secret]", "[secret]", "one", "two", "three", "four"},
		},
		"output goes on after the value on the second row": {
			writes: []string{command + " && echo ok\r\n", "ok\r\n", "$ \r\n", "$ \r\n"},
			want:   []string{"$ deploy --env r100 --token=[secret]", "[secret] && echo ok", "ok", "$", "$"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			got := readLog(t, func(log *Log) {
				log.Hide([]string{secret})
				for _, output := range test.writes {
					log.Write([]byte(output))
				}
			})
			checkLogLines(t, got, test.want)
		})
	}
}

func TestASecretWrappedBeforeTheTerminalGrewWiderIsStillHidden(t *testing.T) {
	// 画面は広がっても折り返し直さないので、右端だった桁のあとに空いた桁が続く。
	got := readLog(t, func(log *Log) {
		log.Hide([]string{"Zq7-hunter2-Kx9"})
		log.Write([]byte("$ deploy --env r100 --token=Zq7-hunter2-Kx9\r\n"))
		log.Resize(terminal.Size{Cols: 80, Rows: 3})
		log.Write([]byte("one\r\ntwo\r\n"))
	})
	checkLogLines(t, got, []string{"$ deploy --env r100 --token=[secret]", "[secret]", "one", "two"})
}

func TestASecretLongerThanARowIsHiddenOnEveryRowItCovers(t *testing.T) {
	// 値は、頭の1字が1行目の右端に、最後の1字が3行目の左端に来る。3行目を受け取ったとき、値の頭はいちばん遠い。
	const prefix = "$ unlock --vault r100 --phrase=pelican "
	secret := strings.Repeat("Tail9", 8) + "Kx"
	if len(prefix) != 39 || len(secret) != 42 {
		t.Fatal("the example must start the secret on the last of the 40 columns and end it on the first of the third row")
	}
	got := readLog(t, func(log *Log) {
		log.Hide([]string{secret})
		log.Write([]byte(prefix + secret + "\r\n"))
		log.Write([]byte("done\r\n$ \r\n$ \r\n$ \r\n"))
	})
	checkLogLines(t, got, []string{prefix + "[secret]", "[secret]", "[secret]", "done", "$", "$", "$"})
}

func TestASpaceOfASecretOnTheLastColumnDoesNotLeaveItShown(t *testing.T) {
	const prefix, secret = "$ unlock --vault r100 --phrase=", "pelican9 dunlin"
	if len(prefix)+strings.IndexByte(secret, ' ') != 39 {
		t.Fatal("the example must put the space of the secret on the last of the 40 columns")
	}
	got := readLog(t, func(log *Log) {
		log.Hide([]string{secret})
		log.Write([]byte(prefix + secret + "\r\n"))
	})
	checkLogLines(t, got, []string{"$ unlock --vault r100 --phrase=[secret]", "[secret]"})
}

// 全角の字は2桁を使う。右端に1桁しか残っていなければ、その字は次の行の頭に出る。右端の2桁をちょうど埋めれば、
// 次の字が次の行の頭に出る。値に色を付けて映すシェルもある。
func TestASecretWithWideCharactersAtTheRightEdgeIsHiddenWhole(t *testing.T) {
	const after = " && echo ok"
	for name, test := range map[string]struct {
		prefix, secret, pen string
		// columns は、値の前の字の桁数である。readLog のターミナルは 40 桁。
		columns int
	}{
		"the second wide character does not fit in the last column": {
			prefix: "$ unlock --vault dunlin --passphrase=", secret: "鍵穴Tail9", columns: 37,
		},
		"a wide character fills the last two columns": {
			prefix: "$ unlock --vault pelican --passphrase=", secret: "鍵Tail9", columns: 38,
		},
		"a wide character after 39 columns of the value and its prefix, in a background colour": {
			prefix: "$ unlock --vault dunlin --passphrase=", secret: "r9鍵Tail9", pen: "\x1b[44m", columns: 37,
		},
		"the second wide character does not fit, in a foreground colour": {
			prefix: "$ unlock --vault dunlin --passphrase=", secret: "鍵穴Tail9", pen: "\x1b[31m", columns: 37,
		},
	} {
		if len(test.prefix) != test.columns {
			t.Fatalf("%s: the example's prefix takes %d columns, want %d", name, len(test.prefix), test.columns)
		}
		hidden := []string{test.prefix + "[secret]", "[secret]" + after}
		checkBothWaysOffTheScreen(t, name, func(log *Log) {
			log.Hide([]string{test.secret})
			log.Write([]byte(test.prefix + test.pen + test.secret + "\x1b[0m" + after + "\r\n"))
		}, hidden)
	}
}

// checkBothWaysOffTheScreen は、write のあと、行が画面から流れても、画面に残ったままログを閉じても、ログの行が
// want になることを確かめる。流れた行と、閉じるときに画面にある行は、別の道で書く。
func checkBothWaysOffTheScreen(t *testing.T, name string, write func(*Log), want []string) {
	t.Helper()
	t.Run(name+", the rows scroll off", func(t *testing.T) {
		got := readLog(t, func(log *Log) {
			write(log)
			log.Write([]byte("ok\r\n$ \r\n$ \r\n"))
		})
		checkLogLines(t, got, append(slices.Clone(want), "ok", "$", "$"))
	})
	t.Run(name+", the rows are on the screen when the log closes", func(t *testing.T) {
		checkLogLines(t, readLog(t, write), want)
	})
}

// 値は、1行目の右端の空白で折り返し、2行目の右端に入らない全角の字で折り返す。
func TestASecretWrappedAtASpaceAndBeforeAWideCharacterIsHiddenWhole(t *testing.T) {
	const prefix = "$ unlock --vault r100 --phrase="
	secret := "pelican9 " + strings.Repeat("dunlin7", 6)[:39] + "鍵穴9"
	if len(prefix)+strings.IndexByte(secret, ' ') != 39 {
		t.Fatal("the example must put the space of the secret on the last of the 40 columns")
	}
	checkBothWaysOffTheScreen(t, "the value wraps twice", func(log *Log) {
		log.Hide([]string{secret})
		log.Write([]byte(prefix + secret + " && echo ok\r\n"))
	}, []string{prefix + "[secret]", "[secret]", "[secret] && echo ok"})
}

// bash は、全角の字が右端の1桁に入らないと、その桁に空白を1つ書いて折り返させ、行の残りを消してから字を書く。
// 値の空白がその桁のすぐ前に来ると、行の右には、値の空白とシェルの書いた空白が並ぶ。
func TestASecretWithASpaceBeforeTheBlankTheShellPutOnTheLastColumnIsHiddenWhole(t *testing.T) {
	const prefix, secret = "$ unlock --vault pelican --password=", "r9 鍵Tail9"
	if len(prefix)+strings.IndexByte(secret, ' ') != 38 {
		t.Fatal("the example must put the space of the secret just before the last of the 40 columns")
	}
	shown := strings.Replace(secret, "鍵", " \x1b[K鍵", 1)
	checkBothWaysOffTheScreen(t, "the shell fills the last column", func(log *Log) {
		log.Hide([]string{secret})
		log.Write([]byte(prefix + shown + " && echo ok\r\n"))
	}, []string{prefix + "[secret]", "[secret] && echo ok"})
}

// bash は、肌の色の付いた絵文字を、絵文字と修飾の2字（4桁）として数える。ログの画面も同じに数えるので、bash が
// 右端の桁に空白を書いて折り返させた位置が、ログの行の右端に合う。
func TestASecretWithAnEmojiAndItsSkinToneIsHiddenWholeWhereTheShellWrappedIt(t *testing.T) {
	const prefix, secret = "$ unlock --vault r100 --phrases=", "👍🏽ab 鍵Tail9"
	if len(prefix) != 32 {
		t.Fatal("the example must put the space of the secret just before the last of the 40 columns")
	}
	shown := strings.Replace(secret, "鍵", " \x1b[K鍵", 1)
	checkBothWaysOffTheScreen(t, "the shell fills the last column", func(log *Log) {
		log.Hide([]string{secret})
		log.Write([]byte(prefix + shown + " && echo ok\r\n"))
	}, []string{prefix + "[secret]", "[secret] && echo ok"})
}

// ターミナルを低くしても、カーソルの行は画面に残り、上へ流れた行はログに入る。値が下の2行にまたがっていても、
// どちらの行も欠けない。
func TestASecretOnTheBottomRowsIsHiddenWholeAfterTheTerminalIsMadeShorter(t *testing.T) {
	const prefix, secret = "$ unlock --vault dunlin --passphrase=", "r9鍵Tail9"
	got := readLog(t, func(log *Log) {
		log.Hide([]string{secret})
		log.Write([]byte("one\r\ntwo\r\n" + prefix + secret))
		log.Resize(terminal.Size{Cols: 40, Rows: 2})
	})
	checkLogLines(t, got, []string{"one", "two", prefix + "[secret]", "[secret]"})
}

// 画面を狭めると、行の右が画面の外に出る。値のある行がそこで切れても、ログは値を丸ごと伏せる。
func TestASecretOnTheScreenIsHiddenWholeAfterTheTerminalIsMadeNarrower(t *testing.T) {
	const prefix, secret = "$ unlock --passphrase=", "r9鍵Tail9"
	for name, columns := range map[string]int{
		"the new right edge is inside the value":             ansi.StringWidth(prefix) + 5,
		"the new right edge cuts a wide character":           ansi.StringWidth(prefix) + 3,
		"the new right edge is where the value starts":       ansi.StringWidth(prefix),
		"the new right edge is before the value, in the row": ansi.StringWidth(prefix) - 4,
	} {
		checkBothWaysOffTheScreen(t, name, func(log *Log) {
			log.Hide([]string{secret})
			log.Write([]byte(prefix + secret + "\r\n"))
			log.Resize(terminal.Size{Cols: uint16(columns), Rows: 3})
		}, []string{prefix + "[secret]"})
	}
}

// 値の空白が右端の桁に来て折り返した行は、画面にあるあいだにターミナルの幅が変わっても、右端までの空いた桁を、
// 行が書かれたときの幅で数える。
func TestASecretWrappedAtASpaceIsHiddenWholeAfterTheTerminalChangesWidth(t *testing.T) {
	const prefix, secret = "$ unlock --vault r100 --phrase=", "pelican9 dunlin"
	if len(prefix)+strings.IndexByte(secret, ' ') != 39 {
		t.Fatal("the example must put the space of the secret on the last of the 40 columns")
	}
	for name, columns := range map[string]uint16{
		"the terminal is made wider":                        60,
		"the terminal is made narrower by the blank column": 39,
		"the terminal is made narrower and cuts the value":  35,
	} {
		checkBothWaysOffTheScreen(t, name, func(log *Log) {
			log.Hide([]string{secret})
			log.Write([]byte(prefix + secret + "\r\n"))
			log.Resize(terminal.Size{Cols: columns, Rows: 3})
		}, []string{prefix + "[secret]", "[secret]"})
	}
}

// 値を打った行にカーソルがあるまま狭めても、シェルが行を描き直せば、ログは描き直した行の値を丸ごと伏せる。
// シェルは、行を消してから（新しい readline）も、消さずに（古い readline）も、頭から書き直す。
func TestASecretOnTheRowTheShellDrawsAgainAfterTheTerminalIsMadeNarrowerIsHiddenWhole(t *testing.T) {
	const prefix, secret = "$ unlock --passphrase=", "r9鍵Tail9"
	columns := ansi.StringWidth(prefix) + 5
	for name, redraw := range map[string]string{
		"the shell erases the row and prints it again": "\r\x1b[K" + prefix + secret,
		"the shell prints the row again over itself":   "\r" + prefix + secret,
	} {
		checkBothWaysOffTheScreen(t, name, func(log *Log) {
			log.Hide([]string{secret})
			log.Write([]byte(prefix + secret))
			log.Resize(terminal.Size{Cols: uint16(columns), Rows: 3})
			log.Write([]byte(redraw + "\r\n"))
		}, []string{prefix + "[secret]", "[secret]"})
	}
}

// 画面を狭めて全角の字の右半分が新しい右端の外に出ても、ログはその字を書く。字はプログラムが書いたものである。
func TestAWideCharacterCutByANarrowerTerminalStaysInTheLog(t *testing.T) {
	const line = "$ echo pelican dunlin 鍵"
	cutColumns := uint16(ansi.StringWidth(line) - 1)
	checkBothWaysOffTheScreen(t, "the terminal is made narrower", func(log *Log) {
		log.Write([]byte(line))
		log.Resize(terminal.Size{Cols: cutColumns, Rows: 3})
		log.Write([]byte("\r\n"))
	}, []string{line})
}

func TestSecretsThatStartAlikeAreHiddenWhole(t *testing.T) {
	got := readLog(t, func(log *Log) {
		log.Hide([]string{"pelican-", "pelican-Tail9secret"})
		log.Write([]byte("$ login pelican-Tail9secret\r\n"))
	})
	checkLogLines(t, got, []string{"$ login [secret]"})
}

func TestASecretHiddenWhileLinesWaitToBeWrittenIsHiddenInThem(t *testing.T) {
	// 長い値があると、消した画面の行は、続きの行が来るまで書かずに留まる。そのあとで伏せる値が増えても、
	// まだ書いていない行には効く。
	got := readLog(t, func(log *Log) {
		log.Hide([]string{strings.Repeat("Zq7-hunter2-Kx9", 40)})
		log.Write([]byte("$ echo pelican-tail-77\r\n\x1b[2J"))
		log.Hide([]string{"pelican-tail-77"})
	})
	checkLogLines(t, got, []string{"$ echo [secret]"})
}

func TestASecretWithALineBreakIsHiddenOnTheLinesTheShellShowsItOn(t *testing.T) {
	// 引用しない改行はコマンドを区切るので、シェルは値の2行目を次のコマンドとして映す。
	got := readLog(t, func(log *Log) {
		log.Hide([]string{"mirage-first-9f\npelican-second-7c"})
		log.Write([]byte("$ unlock mirage-first-9f\r\n$ pelican-second-7c\r\nbash: pelican-second-7c: not found\r\n"))
	})
	checkLogLines(t, got, []string{"$ unlock [secret]", "$ [secret]", "bash: [secret]: not found"})
}

func TestASecretThatOnlyEndsWithALineBreakIsHiddenWhateverItsLength(t *testing.T) {
	got := readLog(t, func(log *Log) {
		log.Hide([]string{"r100pw\n"})
		log.Write([]byte("$ login r100pw\r\n"))
	})
	checkLogLines(t, got, []string{"$ login [secret]"})
}

func TestAShortLineOfASecretWithALineBreakIsLeftSoOrdinaryWordsStay(t *testing.T) {
	// 改行を含む値の短い行まで伏せると、同じ語の通常の出力も消える。
	got := readLog(t, func(log *Log) {
		log.Hide([]string{"r100\npelican-second-7c"})
		log.Write([]byte("$ ssh r100\r\n$ pelican-second-7c\r\n"))
	})
	checkLogLines(t, got, []string{"$ ssh r100", "$ [secret]"})
}

func TestTheLogAndItsFolderAreTheOwnersOnly(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows keeps them private with an ACL (internal/privatefile)")
	}
	root := t.TempDir()
	path := filepath.Join(root, "logs", "web.log")
	log, err := Open(path, terminal.Size{Cols: 40, Rows: 3})
	if err != nil {
		t.Fatal(err)
	}
	log.Close()
	for target, want := range map[string]os.FileMode{path: 0o600, filepath.Dir(path): 0o700} {
		info, err := os.Stat(target)
		if err != nil || info.Mode().Perm() != want {
			t.Errorf("%s: %v, %v; want %v", target, info.Mode().Perm(), err, want)
		}
	}
}

func TestANoteComesAfterTheLinesShownBeforeIt(t *testing.T) {
	// 伏せる値があると、行は続きの行が来るまで手元に留まる。留まっているあいだも順は変わらない。
	for name, secrets := range map[string][]string{"no secret": nil, "a secret to hide": {"Zq7-hunter2-Kx9"}} {
		t.Run(name, func(t *testing.T) {
			got := readLog(t, func(log *Log) {
				log.Hide(secrets)
				log.Write([]byte("one\r\ntwo\r\n$ "))
				log.Note("接続が切断されました。")
				log.Write([]byte("\r\nthree\r\nfour\r\n"))
				log.Note("セッションが終了しました。")
			})
			var order []string
			for _, line := range strings.Split(strings.TrimSuffix(got, "\n"), "\n") {
				if strings.HasPrefix(line, "[sshc] ") {
					line = line[strings.LastIndex(line, " ")+1:]
				}
				order = append(order, line)
			}
			want := []string{"one", "two", "$", "接続が切断されました。", "three", "four", "セッションが終了しました。"}
			if strings.Join(order, "|") != strings.Join(want, "|") {
				t.Fatalf("log = %q, want the lines in %q's order", got, want)
			}
		})
	}
}

func TestAFolderInsideTheSynchronizedFolderIsRefused(t *testing.T) {
	synchronized := filepath.Join(string(filepath.Separator), "home", "me", ".ssh")
	for folder, refused := range map[string]bool{
		synchronized:                              true,
		filepath.Join(synchronized, "logs"):       true,
		filepath.Join(synchronized, "..", ".ssh"): true,
		filepath.Join(synchronized, "..", "logs"): false,
		synchronized + "-logs":                    false,
		filepath.Join(string(filepath.Separator)): false,
	} {
		err := RefuseSynchronized(folder, synchronized, "linux")
		if refused != (err != nil) {
			t.Errorf("RefuseSynchronized(%q) = %v, want refused = %v", folder, err, refused)
		}
	}
	if err := RefuseSynchronized(strings.ToUpper(filepath.Join(synchronized, "logs")), synchronized, "darwin"); err == nil {
		t.Error("a folder that differs only by case was accepted where names do not differ by case")
	}
}

// 画面より長い REP は、同じ行を何度も流す。ログはその行を1行ずつ書かず、そのすぐあとに続いた行の数を書く。
// 伏せる値があると、行は、そのあとに値の長さの分の字が続くまで手元に留まる。留まっているあいだも、続いた行の数は
// その行のあとに来る。長い値は、REP の前の "$ cat x" の行まで留める。
func TestALineRepeatedPastTheScreenIsWrittenWithHowManyMoreFollowed(t *testing.T) {
	for name, secrets := range map[string][]string{
		"no secret": nil,
		"a secret long enough to hold the rows before the repeat": {strings.Repeat("Zq7-hunter2-Kx9", 40)},
	} {
		t.Run(name, func(t *testing.T) {
			got := readLog(t, func(log *Log) {
				log.Hide(secrets)
				log.Write([]byte("$ cat x\r\na\x1b[65535b"))
			})
			lines := strings.Split(strings.TrimSuffix(got, "\n"), "\n")
			if len(lines) > 20 {
				t.Fatalf("log has %d lines for one REP, want the repeated line once with a count", len(lines))
			}
			// 40 字の行に 65536 字を打つと、40 字の行が 1638 行と、16 字の行が1行になる。
			fullRow, fullRows := strings.Repeat("a", 40), 0
			for _, line := range lines[1 : len(lines)-1] {
				if line == fullRow {
					fullRows++
					continue
				}
				// 知らせの行は「[sshc] 日付 時刻 文」である。
				fields := strings.SplitN(line, " ", 4)
				var more int
				if _, err := fmt.Sscanf(fields[len(fields)-1], repeatedLineNote, &more); len(fields) != 4 || err != nil {
					t.Fatalf("line %q is neither the row nor how many more followed: %v", line, err)
				}
				fullRows += more
			}
			if lines[0] != "$ cat x" || fullRows != 1638 || lines[len(lines)-1] != strings.Repeat("a", 16) {
				t.Fatalf("log has %d full rows (want 1638) in %q", fullRows, got)
			}
		})
	}
}
