package releasecheck

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

// compatibilitySource は、タグのソースを尋ねられたら body を status で返す Checker を作る。asked は尋ねられた URL。
func compatibilitySource(status int, body string, asked *[]string) Checker {
	return Checker{Source: "https://source.example/%s/remote_engine.go", HTTP: &http.Client{Transport: releaseTransport(func(request *http.Request) (*http.Response, error) {
		*asked = append(*asked, request.URL.String())
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
	})}}
}

func TestTheRunTargetCompatibilityOfAReleaseIsReadFromTheSourceOfItsTag(t *testing.T) {
	var asked []string
	checker := compatibilitySource(http.StatusOK, "package remoteengine\n\n// 互換の番号。\nconst Compatibility = 6\n", &asked)
	compatibility, err := checker.RunTargetCompatibility(context.Background(), "v1.2.0")
	if err != nil || compatibility != 6 || len(asked) != 1 || asked[0] != "https://source.example/v1.2.0/remote_engine.go" {
		t.Fatalf("compatibility = %d, %v, asked %v", compatibility, err, asked)
	}
}

func TestTheRunTargetCompatibilityIsUnknownWhenTheSourceDoesNotDeclareItOrTheTagIsNotAStableRelease(t *testing.T) {
	var asked []string
	for name, checker := range map[string]Checker{
		"no declaration": compatibilitySource(http.StatusOK, "package remoteengine\n\tconst Compatibility = 6\nconst Compatibility = 0\n", &asked),
		"not found":      compatibilitySource(http.StatusNotFound, "const Compatibility = 6\n", &asked),
	} {
		if compatibility, err := checker.RunTargetCompatibility(context.Background(), "v1.2.0"); !errors.Is(err, ErrCompatibilityUnknown) || compatibility != 0 {
			t.Errorf("%s: compatibility = %d, %v", name, compatibility, err)
		}
	}
	asked = nil
	checker := compatibilitySource(http.StatusOK, "const Compatibility = 6\n", &asked)
	for _, tag := range []string{"main", "v1.2.0-rc.1", "1.2.0", "v1.2.0/../../other"} {
		if _, err := checker.RunTargetCompatibility(context.Background(), tag); !errors.Is(err, ErrCompatibilityUnknown) {
			t.Errorf("tag %q: %v", tag, err)
		}
	}
	if len(asked) != 0 {
		t.Fatalf("asked for the source of a tag that is not a stable release: %v", asked)
	}
}

func TestCatalogCarriesTheRunTargetCompatibilityOfEveryReleaseButTheRunningOne(t *testing.T) {
	var sourceAsked int
	checker := Checker{
		API: "https://api.github.com/repos/aida0710/sshc/releases/latest", Source: "https://source.example/%s/remote_engine.go",
		HTTP: &http.Client{Transport: releaseTransport(func(request *http.Request) (*http.Response, error) {
			body := `{"tag_name":"v1.2.0"}`
			switch {
			case request.URL.Host == "source.example":
				sourceAsked++
				body = "const Compatibility = 6\n"
			case request.URL.Path == "/repos/aida0710/sshc/releases":
				body = `[{"tag_name":"v1.2.0"}]`
			}
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
		})},
	}
	newer, err := checker.Catalog(context.Background(), "v1.1.0")
	if err != nil || newer.Latest.RunTargetCompatibility != 6 {
		t.Fatalf("a newer release: %+v, %v", newer.Latest, err)
	}
	current, err := checker.Catalog(context.Background(), "v1.2.0")
	if err != nil || current.Latest.RunTargetCompatibility != 0 || sourceAsked != 1 {
		t.Fatalf("the running release: %+v, %v, asked %d", current.Latest, err, sourceAsked)
	}
	// リリース前のビルドは最新より新しい。接続先の sshc update が入れるのは最新なので、その番号を読む。
	ahead, err := checker.Catalog(context.Background(), "v1.3.0")
	if err != nil || ahead.Latest.RunTargetCompatibility != 6 || sourceAsked != 2 {
		t.Fatalf("a build ahead of the latest release: %+v, %v, asked %d", ahead.Latest, err, sourceAsked)
	}
}
