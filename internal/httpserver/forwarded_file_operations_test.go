package httpserver

import (
	"regexp"
	"testing"
)

var routeParameter = regexp.MustCompile(`:[^/]+`)

// 画面は、要求のメソッドとパスを ForwardedFileOperations の型と突き合わせて、ファイルの要求かを見分ける。ルーターと違い、
// 固定のパスを優先しない。ファイルを運ばない操作のパスが型に合うと、画面はそれもファイルとして待たせる。
func TestNoForwardedOperationThatCarriesNoFileLooksLikeOneThatDoes(t *testing.T) {
	t.Parallel()
	files := ForwardedFileOperations()
	if len(files) == 0 {
		t.Fatal("no forwarded operation carries a file; the test compares nothing")
	}
	for _, file := range files {
		pattern := regexp.MustCompile("^" + routeParameter.ReplaceAllString(file.Path, "[^/]+") + "$")
		for _, route := range forwardedRoutes {
			if route.file || route.method != file.Method {
				continue
			}
			if pattern.MatchString(sampleRoutePath(route.path)) {
				t.Errorf("%s %s carries no file, but the browser takes it for %s", route.method, route.path, file.Path)
			}
		}
	}
}
