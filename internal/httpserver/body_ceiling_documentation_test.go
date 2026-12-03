package httpserver

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// documentedOperationPattern は、docs/design.md が操作を書く形（`PATCH …/uploads/{id}?range=true`）である。
var documentedOperationPattern = regexp.MustCompile("`((?:GET|POST|PUT|PATCH|DELETE) [^`]+)`")

// documentedLargeBodyOperations は、docs/design.md の「強化とリリースの境界」が、共通の上限
// （MaxRequestBodyCeiling）の例外として挙げる操作を返す。
func documentedLargeBodyOperations(t *testing.T) []string {
	t.Helper()
	document, err := os.ReadFile(filepath.Join("..", "..", "docs", "design.md"))
	if err != nil {
		t.Fatal(err)
	}
	for line := range strings.Lines(string(document)) {
		if !strings.Contains(line, "`MaxRequestBodyCeiling`") {
			continue
		}
		_, afterOpening, opened := strings.Cut(line, "（例外は")
		exceptions, _, closed := strings.Cut(afterOpening, "だけ）")
		if !opened || !closed {
			continue
		}
		var operations []string
		for _, match := range documentedOperationPattern.FindAllStringSubmatch(exceptions, -1) {
			operations = append(operations, match[1])
		}
		return operations
	}
	t.Fatal("docs/design.md has no line that lists the exceptions to MaxRequestBodyCeiling as （例外は…だけ）")
	return nil
}

// documentedOperationNames は、docs/design.md の書き方の操作（`PUT …/text`）が、ルートの型の操作
// （PUT /api/v1/sftp/:alias/text）を指すかを返す。… は前の部分を省いた印、{id} はパスの引数である。
func documentedOperationNames(documented, operation string) bool {
	documentedMethod, documentedPath, _ := strings.Cut(documented, " ")
	method, path, _ := strings.Cut(operation, " ")
	if documentedMethod != method {
		return false
	}
	documentedPath = strings.NewReplacer("{", ":", "}", "").Replace(documentedPath)
	if suffix, abbreviated := strings.CutPrefix(documentedPath, "…"); abbreviated {
		return strings.HasSuffix(path, suffix)
	}
	return path == documentedPath
}

// 共通の上限より大きい本文を受ける操作は、入口で 413 にならない操作として設計の文書に挙げてある。挙げずに
// 例外を足すと、上限の決まりを読む人がその操作を見落とす。取り次がない操作（acceptance の
// thisMachineOnlyOperations）はどれも短い JSON しか受けないので、forwardedRoutes を見れば足りる。
func TestTheOperationsThatTakeABodyLargerThanTheCommonCeilingAreTheOnesTheDesignDocumentNames(t *testing.T) {
	documented := documentedLargeBodyOperations(t)
	if len(documented) == 0 {
		t.Fatal("docs/design.md lists no exception to MaxRequestBodyCeiling")
	}
	named := map[string]bool{}
	for _, route := range forwardedRoutes {
		operation, larger := largerBodyOperation(route)
		if !larger {
			continue
		}
		found := false
		for _, entry := range documented {
			if documentedOperationNames(entry, operation) {
				named[entry], found = true, true
			}
		}
		if !found {
			t.Errorf("%s takes a body larger than MaxRequestBodyCeiling, but docs/design.md does not list it as an exception", operation)
		}
	}
	for _, entry := range documented {
		if !named[entry] {
			t.Errorf("docs/design.md lists %s as taking a larger body, but no operation does", entry)
		}
	}
}

// largerBodyOperation は、route が共通の上限より大きい本文を受けるなら、その操作をルートの型で返す。範囲の
// アップロードの一片のように、クエリで上限が変わる操作は、そのクエリを付けて返す。
func largerBodyOperation(route forwardedRoute) (string, bool) {
	operation := route.method + " /api/v1" + route.path
	path := "/api/v1" + sampleRoutePath(route.path)
	if requestBodyCeiling(httptest.NewRequest(route.method, path, nil)) > MaxRequestBodyCeiling {
		return operation, true
	}
	const uploadRangeQuery = "?range=true"
	if requestBodyCeiling(httptest.NewRequest(route.method, path+uploadRangeQuery, nil)) > MaxRequestBodyCeiling {
		return operation + uploadRangeQuery, true
	}
	return "", false
}
