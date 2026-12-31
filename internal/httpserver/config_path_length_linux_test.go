package httpserver

import (
	"net/http"
	"strings"
	"testing"
)

// Linux の名前の上限は UTF-8 の255バイトなので、日本語の名前は、文字数では短くても OS が断る。
func Test日本語の長い名前はOSが断っても長すぎると返す(t *testing.T) {
	harness := newConfigHarness(t)
	const longerThanLinuxAllows = 100

	response := harness.call(t, http.MethodPost, newFileSave, newFileBody(strings.Repeat("あ", longerThanLinuxAllows)), true, true)

	if !strings.Contains(response.Body.String(), `"reason":"path_too_long"`) {
		t.Fatalf("response = %d, body %s", response.Code, response.Body.String())
	}
}
