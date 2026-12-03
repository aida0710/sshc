package acceptance_test

import (
	"bufio"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// 位置引数とネストの上限（AGENTS.md「コードの書き方」）。Web では Oxlint の max-params と max-depth が
// 同じ値で検査している。
const (
	maxPositionalParameters = 3
	maxNestingDepth         = 3
)

// functionShapeAllowlist は、検査を入れた時点で上限を超えていた関数の一覧の、リポジトリの根からのパスである。
// 書式はファイルの頭にある。
const functionShapeAllowlist = "scripts/ci/go-function-shape-allowed.tsv"

// 上限を超えたものの種類。一覧の3列目に書く。
const (
	shapeParameters = "params"
	shapeDepth      = "depth"
)

// shapeExcess は、関数ひとつが上限を超えた量である。
type shapeExcess struct {
	file string
	// function は関数の名前で、メソッドは「型.メソッド」と書く。
	function string
	// kind は shapeParameters か shapeDepth である。
	kind  string
	value int
}

func (excess shapeExcess) key() string {
	return excess.file + "\t" + excess.function + "\t" + excess.kind
}

// functionShapeExcesses は、Go のファイルひとつから、位置引数かネストが上限を超えた関数を返す。
//
// 位置引数は、レシーバーを除いた引数の数である。context.Context は数えない。Go では context を
// 構造体に入れず、先頭の引数で渡す決まりで、呼び出し側では ctx と書くだけなので、何を渡したか
// 読み違えることがない。
//
// ネストは、if・for・range・switch・select を1段と数え、else if は if と同じ段に数える
// （Oxlint の max-depth と同じ）。関数リテラルの中は、Oxlint と同じく0段から数え直し、
// 外の関数の段として扱う。関数リテラルの位置引数は数えない。多くはコールバックで、形を呼ぶ側が決める。
func functionShapeExcesses(relative, contents string) ([]shapeExcess, error) {
	file, err := parser.ParseFile(token.NewFileSet(), relative, contents, parser.ParseComments)
	if err != nil {
		return nil, err
	}
	// 生成したコードは、生成元を直す。
	if ast.IsGenerated(file) {
		return nil, nil
	}
	contextPackage := importedPackageName(file, "context")
	var excesses []shapeExcess
	for _, declaration := range file.Decls {
		function, isFunction := declaration.(*ast.FuncDecl)
		if !isFunction {
			continue
		}
		name := functionName(function)
		if parameters := positionalParameters(function.Type, contextPackage); parameters > maxPositionalParameters {
			excesses = append(excesses, shapeExcess{file: relative, function: name, kind: shapeParameters, value: parameters})
		}
		if depth := functionNesting(function.Body); depth > maxNestingDepth {
			excesses = append(excesses, shapeExcess{file: relative, function: name, kind: shapeDepth, value: depth})
		}
	}
	return excesses, nil
}

// functionName は、関数の名前を返す。メソッドは「型.メソッド」にする。
func functionName(function *ast.FuncDecl) string {
	if function.Recv == nil || len(function.Recv.List) == 0 {
		return function.Name.Name
	}
	receiver := function.Recv.List[0].Type
	if pointer, isPointer := receiver.(*ast.StarExpr); isPointer {
		receiver = pointer.X
	}
	// 型引数を持つ型（Set[T]）は、型の名前だけにする。
	switch generic := receiver.(type) {
	case *ast.IndexExpr:
		receiver = generic.X
	case *ast.IndexListExpr:
		receiver = generic.X
	}
	if typeName, isIdentifier := receiver.(*ast.Ident); isIdentifier {
		return typeName.Name + "." + function.Name.Name
	}
	return function.Name.Name
}

func positionalParameters(function *ast.FuncType, contextPackage string) int {
	count := 0
	for _, field := range function.Params.List {
		if isContextType(field.Type, contextPackage) {
			continue
		}
		// 名前の無い引数（func(int, int)）も1つずつ数える。
		count += max(1, len(field.Names))
	}
	return count
}

func isContextType(expression ast.Expr, contextPackage string) bool {
	selector, isSelector := expression.(*ast.SelectorExpr)
	if !isSelector || selector.Sel.Name != "Context" {
		return false
	}
	packageName, isIdentifier := selector.X.(*ast.Ident)
	return isIdentifier && contextPackage != "" && packageName.Name == contextPackage
}

// functionNesting は、関数の本体と、その中の関数リテラルのうち、最も深いネストの段の数を返す。
func functionNesting(body *ast.BlockStmt) int {
	if body == nil {
		return 0
	}
	deepest := deepestNesting(body.List)
	ast.Inspect(body, func(node ast.Node) bool {
		if literal, isLiteral := node.(*ast.FuncLit); isLiteral {
			deepest = max(deepest, deepestNesting(literal.Body.List))
		}
		return true
	})
	return deepest
}

// deepestNesting は、文の並びの中で最も深いネストの段の数を返す。式の中の関数リテラルには入らない。
func deepestNesting(statements []ast.Stmt) int {
	deepest := 0
	for _, statement := range statements {
		deepest = max(deepest, statementNesting(statement))
	}
	return deepest
}

func statementNesting(statement ast.Stmt) int {
	switch typed := statement.(type) {
	case *ast.IfStmt:
		return 1 + ifChainNesting(typed)
	case *ast.ForStmt:
		return 1 + deepestNesting(typed.Body.List)
	case *ast.RangeStmt:
		return 1 + deepestNesting(typed.Body.List)
	case *ast.SwitchStmt:
		return 1 + clausesNesting(typed.Body)
	case *ast.TypeSwitchStmt:
		return 1 + clausesNesting(typed.Body)
	case *ast.SelectStmt:
		return 1 + clausesNesting(typed.Body)
	case *ast.BlockStmt:
		return deepestNesting(typed.List)
	case *ast.LabeledStmt:
		return statementNesting(typed.Stmt)
	}
	return 0
}

// ifChainNesting は、if の本体と、続く else・else if の本体のうち、最も深い段の数を返す。
// else if は、続けて書いた分岐なので、if と同じ段に数える。
func ifChainNesting(statement *ast.IfStmt) int {
	deepest := deepestNesting(statement.Body.List)
	switch next := statement.Else.(type) {
	case *ast.IfStmt:
		deepest = max(deepest, ifChainNesting(next))
	case *ast.BlockStmt:
		deepest = max(deepest, deepestNesting(next.List))
	}
	return deepest
}

func clausesNesting(body *ast.BlockStmt) int {
	deepest := 0
	for _, clause := range body.List {
		switch typed := clause.(type) {
		case *ast.CaseClause:
			deepest = max(deepest, deepestNesting(typed.Body))
		case *ast.CommClause:
			deepest = max(deepest, deepestNesting(typed.Body))
		}
	}
	return deepest
}

// readFunctionShapeAllowlist は、一覧の行を「ファイル<TAB>関数<TAB>種類」から上限への対応にする。
func readFunctionShapeAllowlist(t *testing.T) map[string]int {
	t.Helper()
	listed, err := os.Open(filepath.Join("..", "..", filepath.FromSlash(functionShapeAllowlist)))
	if err != nil {
		t.Fatal(err)
	}
	defer listed.Close()
	limits := map[string]int{}
	scanner := bufio.NewScanner(listed)
	for lineNumber := 1; scanner.Scan(); lineNumber++ {
		line := scanner.Text()
		if strings.TrimSpace(line) == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Split(line, "\t")
		limit, err := strconv.Atoi(fields[len(fields)-1])
		if len(fields) != 4 || err != nil || (fields[2] != shapeParameters && fields[2] != shapeDepth) {
			t.Fatalf("%s:%d が「ファイル<TAB>関数<TAB>params か depth<TAB>上限」の形ではない: %q", functionShapeAllowlist, lineNumber, line)
		}
		key := strings.Join(fields[:3], "\t")
		if _, listedTwice := limits[key]; listedTwice {
			t.Fatalf("%s:%d が同じ関数を2回載せている: %q", functionShapeAllowlist, lineNumber, line)
		}
		limits[key] = limit
	}
	if err := scanner.Err(); err != nil {
		t.Fatal(err)
	}
	return limits
}

// TestGoFunctionsTakeAtMostThreeParametersAndNestAtMostThreeLevels は、Go の関数が、位置引数を
// 3つまで、ネストを3段までに収めるようにする（AGENTS.md「コードの書き方」）。
//
// 検査を入れた時点で超えていた関数は、一覧（scripts/ci/go-function-shape-allowed.tsv）に、そのときの
// 数を上限として載せてある。一覧に無い関数が超えたとき、一覧の関数が上限よりさらに超えたとき、
// 一覧の関数が上限に収まったとき（行を消すため）に落ちる。
func TestGoFunctionsTakeAtMostThreeParametersAndNestAtMostThreeLevels(t *testing.T) {
	t.Parallel()
	limits := readFunctionShapeAllowlist(t)
	measured := map[string]bool{}
	var unlisted, worsened []string
	goSourceFiles(t, func(relative, contents string) {
		// third_party は外から取り込んだコードで、手元の決まりで書き換えない。
		if strings.HasPrefix(relative, "third_party/") {
			return
		}
		excesses, err := functionShapeExcesses(relative, contents)
		if err != nil {
			t.Fatalf("parse %s: %v", relative, err)
		}
		for _, excess := range excesses {
			limit, listed := limits[excess.key()]
			measured[excess.key()] = true
			switch {
			case !listed:
				unlisted = append(unlisted, fmt.Sprintf("%s\t%d", excess.key(), excess.value))
			case excess.value > limit:
				worsened = append(worsened, fmt.Sprintf("%s\t%d（一覧の上限は %d）", excess.key(), excess.value, limit))
			}
		}
	})
	var settled []string
	for key := range limits {
		if !measured[key] {
			settled = append(settled, key)
		}
	}
	slices.Sort(unlisted)
	slices.Sort(worsened)
	slices.Sort(settled)
	if len(unlisted) != 0 {
		t.Errorf("Go の関数が、位置引数 %d つかネスト %d 段を超えている（ファイル・関数・種類・数）。位置引数は名前付きの"+
			"引数（構造体）にまとめ、ネストは早期 return か意味のある名前の関数への抽出で浅くする。%s には足さない:\n  %s",
			maxPositionalParameters, maxNestingDepth, functionShapeAllowlist, strings.Join(unlisted, "\n  "))
	}
	if len(worsened) != 0 {
		t.Errorf("一覧に載せた関数の位置引数かネストが、一覧の上限よりさらに増えた。増やさずに直す:\n  %s", strings.Join(worsened, "\n  "))
	}
	if len(settled) != 0 {
		t.Errorf("一覧の関数が上限に収まった（または名前や場所が変わった）。%s から行を消す。関数を動かしただけなら、"+
			"新しい場所で載せ直す:\n  %s", functionShapeAllowlist, strings.Join(settled, "\n  "))
	}
}

func TestTheFunctionShapeCheckCountsParametersAndNestingLikeOxlint(t *testing.T) {
	t.Parallel()
	for _, example := range []struct {
		name         string
		source       string
		wantExcesses []string
	}{
		{
			name:         "four parameters are flagged",
			source:       "func connect(alias, host string, port int, user string) {}\n",
			wantExcesses: []string{"connect params 4"},
		},
		{
			name:   "three parameters and a variadic one are not flagged",
			source: "func connect(alias, host string, ports ...int) {}\n",
		},
		{
			name:         "unnamed parameters are counted one by one",
			source:       "type dialer interface{}\n\nfunc (dialer) dial(string, string, int, bool) {}\n",
			wantExcesses: []string{"dialer.dial params 4"},
		},
		{
			name:   "a context does not count as a parameter",
			source: "import \"context\"\n\nfunc connect(ctx context.Context, alias, host string, port int) {}\n",
		},
		{
			name:         "a Context of another package counts as a parameter",
			source:       "import \"mirage\"\n\nfunc connect(ctx mirage.Context, alias, host string, port int) {}\n",
			wantExcesses: []string{"connect params 4"},
		},
		{
			name: "the receiver does not count as a parameter",
			source: "type pelican[T any] struct{}\n\n" +
				"func (*pelican[T]) connect(alias, host string, port int) {}\n",
		},
		{
			name: "four levels of if, for, switch and select are flagged",
			source: "func drain(lines [][]string, done chan bool) {\n\tfor _, line := range lines {\n\t\tif len(line) > 0 {\n" +
				"\t\t\tswitch line[0] {\n\t\t\tcase \"r100\":\n\t\t\t\tselect {\n\t\t\t\tcase <-done:\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n}\n",
			wantExcesses: []string{"drain depth 4"},
		},
		{
			name: "else if stays on the level of its if",
			source: "func pick(a, b, c bool) {\n\tif a {\n\t} else if b {\n\t} else if c {\n\t} else if !a {\n" +
				"\t\tfor {\n\t\t\tfor {\n\t\t\t}\n\t\t}\n\t}\n}\n",
		},
		{
			name: "a nested if inside else is one level deeper",
			source: "func pick(a, b, c bool) {\n\tif a {\n\t} else {\n\t\tif b {\n\t\t\tif c {\n\t\t\t\tif !a {\n" +
				"\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n}\n",
			wantExcesses: []string{"pick depth 4"},
		},
		{
			name: "a function literal starts counting again from zero",
			source: "func each(items []string, visit func(func())) {\n\tfor range items {\n\t\tif len(items) > 1 {\n" +
				"\t\t\tvisit(func() {\n\t\t\t\tfor {\n\t\t\t\t\tif true {\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t})\n\t\t}\n\t}\n}\n",
		},
		{
			name: "deep nesting inside a function literal is flagged on the enclosing function",
			source: "func each(run func(func())) {\n\trun(func() {\n\t\tfor {\n\t\t\tfor {\n\t\t\t\tfor {\n" +
				"\t\t\t\t\tif true {\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t})\n}\n",
			wantExcesses: []string{"each depth 4"},
		},
		{
			name:   "generated code is not checked",
			source: "// Code generated by dunlin. DO NOT EDIT.\n\npackage example\n\nfunc connect(alias, host string, port int, user string) {}\n",
		},
	} {
		t.Run(example.name, func(t *testing.T) {
			t.Parallel()
			source := example.source
			if !strings.Contains(source, "package example") {
				source = "package example\n\n" + source
			}
			excesses, err := functionShapeExcesses("example.go", source)
			if err != nil {
				t.Fatal(err)
			}
			var got []string
			for _, excess := range excesses {
				got = append(got, fmt.Sprintf("%s %s %d", excess.function, excess.kind, excess.value))
			}
			if !slices.Equal(got, example.wantExcesses) {
				t.Errorf("excesses = %q, want %q", got, example.wantExcesses)
			}
		})
	}
}
