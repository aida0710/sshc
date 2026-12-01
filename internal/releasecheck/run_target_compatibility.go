package releasecheck

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strconv"
)

// RunTargetCompatibilitySource は、リリースのタグ（%s）のソースのうち、リモートセッションの互換の番号
// （remoteengine.Compatibility）を書いたファイルの場所である。sshc update がタグの installer を読むのと同じ host で、
// リリースの成果物を増やさずに、公開済みのどのタグの番号も読める。
const RunTargetCompatibilitySource = "https://raw.githubusercontent.com/aida0710/sshc/%s/internal/remoteengine/remote_engine.go"

// maxCompatibilitySourceBytes は、番号を読むために受け取るソースの上限である。
const maxCompatibilitySourceBytes = 1 << 20

// ErrCompatibilityUnknown は、タグのソースから互換の番号を読めなかったことを表す。
var ErrCompatibilityUnknown = errors.New("the run-target compatibility of the release is unknown")

// compatibilityDeclaration は、ソースが番号を宣言する行である。remoteengine のテストが、今のソースをこの形で
// 読めることを確かめる。
var compatibilityDeclaration = regexp.MustCompile(`(?m)^const Compatibility = ([0-9]{1,6})$`)

// ParseRunTargetCompatibility は、remoteengine のソースから互換の番号を読む。
func ParseRunTargetCompatibility(source []byte) (int, bool) {
	found := compatibilityDeclaration.FindSubmatch(source)
	if found == nil {
		return 0, false
	}
	compatibility, err := strconv.Atoi(string(found[1]))
	return compatibility, err == nil && compatibility > 0
}

// RunTargetCompatibility は、tag のリリースのリモートセッションの互換の番号を、そのタグのソースから読む。
// 更新の確認に出すためだけに使い、読めなくても更新は止めない。
func (c Checker) RunTargetCompatibility(ctx context.Context, tag string) (int, error) {
	stable, ok := StableTag(tag)
	if c.Source == "" || !ok || stable != tag {
		return 0, ErrCompatibilityUnknown
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, fmt.Sprintf(c.Source, tag), nil)
	if err != nil {
		return 0, err
	}
	response, err := c.client().Do(request)
	if err != nil {
		return 0, err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("%w: the source answered %d", ErrCompatibilityUnknown, response.StatusCode)
	}
	source, err := io.ReadAll(io.LimitReader(response.Body, maxCompatibilitySourceBytes))
	if err != nil {
		return 0, err
	}
	compatibility, ok := ParseRunTargetCompatibility(source)
	if !ok {
		return 0, ErrCompatibilityUnknown
	}
	return compatibility, nil
}
