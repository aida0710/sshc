package acceptance_test

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"unicode"
)

// sleepAllowedMarker は、テストの time.Sleep を残す理由を書くコメントの頭である。
const sleepAllowedMarker = "// sleep-allowed:"

// unexplainedSleeps は、Go のテストのファイルひとつから、理由を書かずに time.Sleep を
// 使っている行を返す。
//
// 呼び出しのほか、関数の値として渡す形も数える。どちらも決まった長さだけ止まる。
// 許すのは、すぐ上の行が「// sleep-allowed: 日本語の理由」だけのときである。
func unexplainedSleeps(relative, contents string) ([]int, error) {
	fileSet := token.NewFileSet()
	file, err := parser.ParseFile(fileSet, relative, contents, 0)
	if err != nil {
		return nil, err
	}
	timePackage := timePackageName(file)
	if timePackage == "" {
		return nil, nil
	}
	sourceLines := strings.Split(contents, "\n")
	var unexplained []int
	ast.Inspect(file, func(node ast.Node) bool {
		selector, isSelector := node.(*ast.SelectorExpr)
		if !isSelector || selector.Sel.Name != "Sleep" {
			return true
		}
		if receiver, isIdentifier := selector.X.(*ast.Ident); !isIdentifier || receiver.Name != timePackage {
			return true
		}
		line := fileSet.Position(selector.Pos()).Line
		// line は 1 から数えるので、すぐ上の行は sourceLines[line-2] である。
		if line < 2 || !statesASleepReason(sourceLines[line-2]) {
			unexplained = append(unexplained, line)
		}
		return true
	})
	return unexplained, nil
}

// timePackageName は、file が "time" を import するときの名前を返す。import しなければ空を返す。
func timePackageName(file *ast.File) string {
	for _, spec := range file.Imports {
		if imported, err := strconv.Unquote(spec.Path.Value); err != nil || imported != "time" {
			continue
		}
		if spec.Name != nil {
			return spec.Name.Name
		}
		return "time"
	}
	return ""
}

// statesASleepReason は、line が「// sleep-allowed: 日本語の理由」だけの行かを返す。
func statesASleepReason(line string) bool {
	reason, marked := strings.CutPrefix(strings.TrimSpace(line), sleepAllowedMarker)
	if !marked {
		return false
	}
	for _, character := range reason {
		if unicode.In(character, unicode.Hiragana, unicode.Katakana, unicode.Han) {
			return true
		}
	}
	return false
}

// trackedGoTestFiles は、git に入っている Go のテストのファイルを、リポジトリの根からの
// パスで返す。作業ツリーに置いただけのファイルは数えない。
func trackedGoTestFiles(t *testing.T) (repository string, tracked []string) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is required to list the tracked files")
	}
	repository, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(repository, ".git")); err != nil {
		t.Skip("the source tree is not a git checkout")
	}
	listed, err := exec.Command("git", "-C", repository, "ls-files", "-z", "--", "*_test.go").Output()
	if err != nil {
		t.Fatalf("git ls-files: %v", err)
	}
	return repository, strings.FieldsFunc(string(listed), func(character rune) bool { return character == 0 })
}

// TestGoTestsSleepOnlyWithAStatedReason は、Go のテストが、決まった長さだけ止まって
// 状態の変化を待たないようにする。
//
// 決まった長さの待ちは、混んだ CI では足りずに落ち、空いたマシンでは無駄に長い。状態を
// 見て待つなら testwait の待ち方を使い、待つ相手（チャネル、context）があればそれを待つ。
// 遅い相手を真似る、起きないことを確かめるために時間を置く、のように理由があるときだけ、
// すぐ上の行に理由を書いて残す。
func TestGoTestsSleepOnlyWithAStatedReason(t *testing.T) {
	t.Parallel()
	repository, tracked := trackedGoTestFiles(t)
	var found []string
	for _, relative := range tracked {
		contents, err := os.ReadFile(filepath.Join(repository, filepath.FromSlash(relative)))
		if err != nil {
			t.Fatal(err)
		}
		lines, err := unexplainedSleeps(relative, string(contents))
		if err != nil {
			t.Fatalf("parse %s: %v", relative, err)
		}
		for _, line := range lines {
			found = append(found, fmt.Sprintf("%s:%d", relative, line))
		}
	}
	if len(found) != 0 {
		t.Errorf("テストが理由を書かずに time.Sleep で待っている（%d か所）。状態が変わるのを待つなら testwait の "+
			"UntilWithin や ReachedWithin を使い、待つ相手（チャネル、context）があればそれを待つ。理由があって残す"+
			"ときは、すぐ上の行に「%s 日本語の理由」を書く:\n  %s",
			len(found), sleepAllowedMarker, strings.Join(found, "\n  "))
	}
}

func TestTheSleepCheckAcceptsASleepOnlyWithAReasonOnTheLineAbove(t *testing.T) {
	t.Parallel()
	for _, example := range []struct {
		name            string
		source          string
		wantUnexplained int
	}{
		{
			name:            "a sleep on its own is flagged",
			source:          "import \"time\"\n\nfunc wait() {\n\ttime.Sleep(time.Millisecond)\n}\n",
			wantUnexplained: 1,
		},
		{
			name:            "a sleep in the post statement of a for loop is flagged",
			source:          "import \"time\"\n\nfunc wait(ready func() bool) {\n\tfor ; !ready(); time.Sleep(time.Millisecond) {\n\t}\n}\n",
			wantUnexplained: 1,
		},
		{
			name: "a sleep in a function set on a struct field is flagged",
			source: "import \"time\"\n\ntype server struct{ onShell func() }\n\n" +
				"var slow = server{\n\tonShell: func() { time.Sleep(time.Second) },\n}\n",
			wantUnexplained: 1,
		},
		{
			name:            "a sleep passed as a function value is flagged",
			source:          "import \"time\"\n\nvar pause = time.Sleep\n",
			wantUnexplained: 1,
		},
		{
			name:            "a sleep through a renamed import is flagged",
			source:          "import clock \"time\"\n\nfunc wait() {\n\tclock.Sleep(clock.Millisecond)\n}\n",
			wantUnexplained: 1,
		},
		{
			name:            "a marker without a reason does not allow the sleep",
			source:          "import \"time\"\n\nfunc wait() {\n\t// sleep-allowed:\n\ttime.Sleep(time.Millisecond)\n}\n",
			wantUnexplained: 1,
		},
		{
			name:            "a reason without Japanese does not allow the sleep",
			source:          "import \"time\"\n\nfunc wait() {\n\t// sleep-allowed: just in case\n\ttime.Sleep(time.Millisecond)\n}\n",
			wantUnexplained: 1,
		},
		{
			name: "a reason two lines above does not allow the sleep",
			source: "import \"time\"\n\nfunc wait() {\n\t// sleep-allowed: 偽のサーバーの遅い応答を真似る。\n\n" +
				"\ttime.Sleep(time.Millisecond)\n}\n",
			wantUnexplained: 1,
		},
		{
			name: "a reason after code on the line above does not allow the sleep",
			source: "import \"time\"\n\nfunc wait(ready func() bool) {\n\t_ = ready() // sleep-allowed: 偽のサーバーの遅い応答を真似る。\n" +
				"\ttime.Sleep(time.Millisecond)\n}\n",
			wantUnexplained: 1,
		},
		{
			name: "a reason on the line above allows the sleep",
			source: "import \"time\"\n\nfunc wait() {\n\t// sleep-allowed: 偽のサーバーの遅い応答を真似る。\n" +
				"\ttime.Sleep(time.Millisecond)\n}\n",
			wantUnexplained: 0,
		},
		{
			name: "a reason above a for loop allows the sleep in its post statement",
			source: "import \"time\"\n\nfunc wait(ready func() bool) {\n\t// sleep-allowed: 偽のサーバーの遅い応答を真似る。\n" +
				"\tfor ; !ready(); time.Sleep(time.Millisecond) {\n\t}\n}\n",
			wantUnexplained: 0,
		},
		{
			name: "a Sleep that is not the time package is not a sleep",
			source: "import \"time\"\n\ntype clock struct{}\n\nfunc (clock) Sleep(time.Duration) {}\n\n" +
				"func wait(fake clock, setSleep func(func(time.Duration))) {\n\tfake.Sleep(time.Second)\n\tsetSleep(func(time.Duration) {})\n}\n",
			wantUnexplained: 0,
		},
		{
			name:            "a sleep written in a string is not a sleep",
			source:          "import \"time\"\n\nconst example = \"time.Sleep(time.Second)\"\n\nvar limit = time.Second\n",
			wantUnexplained: 0,
		},
	} {
		t.Run(example.name, func(t *testing.T) {
			t.Parallel()
			lines, err := unexplainedSleeps("example_test.go", "package example\n\n"+example.source)
			if err != nil {
				t.Fatal(err)
			}
			if len(lines) != example.wantUnexplained {
				t.Errorf("unexplained sleeps on lines %v, want %d", lines, example.wantUnexplained)
			}
		})
	}
}
