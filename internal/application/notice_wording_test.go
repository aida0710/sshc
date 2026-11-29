package application

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// noticeCodesInThisPackage は、このパッケージの製品のコードが定める Notice code（Notice で始まる文字列の定数）を返す。
func noticeCodesInThisPackage(t *testing.T) []string {
	t.Helper()
	entries, err := os.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	var codes []string
	for _, entry := range entries {
		if !strings.HasSuffix(entry.Name(), ".go") || strings.HasSuffix(entry.Name(), "_test.go") {
			continue
		}
		file, err := parser.ParseFile(token.NewFileSet(), entry.Name(), nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, declaration := range file.Decls {
			general, ok := declaration.(*ast.GenDecl)
			if !ok || general.Tok != token.CONST {
				continue
			}
			for _, spec := range general.Specs {
				value := spec.(*ast.ValueSpec)
				for index, name := range value.Names {
					if !strings.HasPrefix(name.Name, "Notice") || index >= len(value.Values) {
						continue
					}
					literal, ok := value.Values[index].(*ast.BasicLit)
					if !ok || literal.Kind != token.STRING {
						continue
					}
					code, err := strconv.Unquote(literal.Value)
					if err != nil {
						t.Fatal(err)
					}
					codes = append(codes, code)
				}
			}
		}
	}
	slices.Sort(codes)
	return codes
}

func readWebSource(t *testing.T, relative string) string {
	t.Helper()
	contents, err := os.ReadFile(filepath.Join("..", "..", "web", "src", filepath.FromSlash(relative)))
	if err != nil {
		t.Fatal(err)
	}
	return string(contents)
}

// 画面（web/src/connections/NoticeList.tsx）は、訳の無いコードをそのまま出す。Go が出すコードに訳が無いと、
// 保存のプレビューに「group_directory_created」のような機械の文字列が出る。逆に Go が出さなくなったコードの
// 訳は、どこからも使われずに残る。
func TestEveryNoticeCodeHasAScreenTranslationAndNoTranslationOutlivesItsCode(t *testing.T) {
	codes := noticeCodesInThisPackage(t)
	if len(codes) < 20 {
		t.Fatalf("read %d notice codes from the package, want the whole list", len(codes))
	}

	noticeList := readWebSource(t, "connections/NoticeList.tsx")
	var mapped []string
	for _, match := range regexp.MustCompile(`(?m)^\s+([a-z_]+): "notice\.([a-z_]+)",$`).FindAllStringSubmatch(noticeList, -1) {
		if match[1] != match[2] {
			t.Errorf("NoticeList maps %s to notice.%s, want notice.%s", match[1], match[2], match[1])
		}
		mapped = append(mapped, match[1])
	}
	slices.Sort(mapped)
	if !slices.Equal(mapped, codes) {
		t.Errorf("codes NoticeList translates = %v\nwant the notice codes Go defines %v", mapped, codes)
	}

	for _, catalogue := range []string{"i18n/messages/ja.ts", "i18n/messages/en.ts"} {
		messages := readWebSource(t, catalogue)
		for _, code := range codes {
			if !strings.Contains(messages, `"notice.`+code+`":`) {
				t.Errorf("%s has no notice.%s", catalogue, code)
			}
		}
	}
}
