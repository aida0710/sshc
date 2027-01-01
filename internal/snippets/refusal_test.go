package snippets

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

// refusalWordingPath は、断った理由を画面の文にする表である。
const refusalWordingPath = "../../web/src/snippets/snippetRefusal.ts"

var declaredRefusalReason = regexp.MustCompile(`(?m)^\s+Reason\w+\s+RefusalReason = "(\w+)"$`)

// TestEveryRefusalReasonHasWordingOnTheScreen は、理由を足したときに、画面の文を足し忘れたら知らせる。文が無いと、画面は
// どこを直せばよいかを言えない。
func TestEveryRefusalReasonHasWordingOnTheScreen(t *testing.T) {
	declarations, err := os.ReadFile("refusal.go")
	if err != nil {
		t.Fatal(err)
	}
	wording, err := os.ReadFile(refusalWordingPath)
	if err != nil {
		t.Fatal(err)
	}
	reasons := declaredRefusalReason.FindAllStringSubmatch(string(declarations), -1)
	if len(reasons) == 0 {
		t.Fatal("no reason was read from refusal.go; the way they are collected is broken")
	}
	for _, reason := range reasons {
		if !strings.Contains(string(wording), "\n  "+reason[1]+": ") {
			t.Errorf("%s has no wording in %s", reason[1], refusalWordingPath)
		}
	}
}
