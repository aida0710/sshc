package httpserver

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"testing"
)

// saveProblemMessagePath は、設定と接続先の保存が断られたときの code を、画面が文に訳す表である。
var saveProblemMessagePath = filepath.Join("..", "..", "web", "src", "ui", "saveProblemMessage.ts")

// saveRefusalFunctions は、設定と接続先の保存の失敗を code に変える関数と、そのファイルである。
var saveRefusalFunctions = map[string]string{
	"serviceProblem": "config_requests.go", "connectionProblem": "connections.go", "boundaryRefusalFor": "boundary_refusal.go",
}

var refusalCode = regexp.MustCompile(`^[a-z]+(_[a-z]+)+$`)

// 設定と接続先の保存が断られる code は、どれも画面が自分の文に訳す。表に無い code は「要求を完了できませんでした。」
// だけになり、何を直せばよいかが伝わらない。code を足したら、同じ変更で表と ja.ts・en.ts に文を足す。
func TestEverySaveRefusalHasWordingOnTheScreen(t *testing.T) {
	table, err := os.ReadFile(saveProblemMessagePath)
	if err != nil {
		t.Fatal(err)
	}
	for name, file := range saveRefusalFunctions {
		codes := refusalCodesIn(t, file, name)
		// 拾い方を壊したときに、何も比べずに通らないようにする。
		if len(codes) < 4 {
			t.Fatalf("only %v were read from %s; the way they are collected is broken", codes, name)
		}
		for _, code := range codes {
			assertWorded(t, string(table), code)
		}
	}
	for _, entry := range saveRefusalReasons {
		assertWorded(t, string(table), entry.reason)
	}
}

// assertWorded は、画面の表に code の行があるかを確かめる。workspace_ で始まる code は、どの画面でも同じ文を出す
// web/src/api/workspaceRefusals.ts にあり、画面の表はそれを含む。
func assertWorded(t *testing.T, table, code string) {
	t.Helper()
	if code == "workspace_busy" || code == "workspace_pending_transaction" {
		return
	}
	if !regexp.MustCompile(`(?m)^\s+(case ")?` + code + `"?:`).MatchString(table) {
		t.Errorf("%s has no wording in %s", code, saveProblemMessagePath)
	}
}

// refusalCodesIn は、file の関数 name が書く code の文字列を返す。
func refusalCodesIn(t *testing.T, file, name string) []string {
	t.Helper()
	parsed, err := parser.ParseFile(token.NewFileSet(), file, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	var codes []string
	for _, declaration := range parsed.Decls {
		function, ok := declaration.(*ast.FuncDecl)
		if !ok || function.Name.Name != name {
			continue
		}
		ast.Inspect(function, func(node ast.Node) bool {
			literal, ok := node.(*ast.BasicLit)
			if !ok || literal.Kind != token.STRING {
				return true
			}
			if value, err := strconv.Unquote(literal.Value); err == nil && refusalCode.MatchString(value) {
				codes = append(codes, value)
			}
			return true
		})
	}
	slices.Sort(codes)
	return slices.Compact(codes)
}
