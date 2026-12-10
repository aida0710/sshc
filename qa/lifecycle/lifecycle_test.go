//go:build lifecycle_qa

package lifecycle

import (
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"
)

// installSSHC は、make qa-lifecycle がマシンに置いた sshc を、install.sh が入れたのと同じ形で置く。
// サービスに登録できるのは、管理元（導入の記録）を確かめられる実行ファイルだけである。
func installSSHC(t *testing.T, m machine) {
	t.Helper()
	m.must(t, `mkdir -p ~/.local/bin && cp /qa-sshc `+managedExecutable+`.new && mv `+managedExecutable+`.new `+managedExecutable+`
digest=$(sha256sum `+managedExecutable+` | cut -d" " -f1)
printf '{"schemaVersion":1,"manager":"install.sh","repository":"aida0710/sshc","version":"%s","sha256":"%s"}\n' "$(sshc version | cut -d" " -f2)" "$digest" > ~/.local/bin/.sshc-install-receipt.json`)
}

// outcome は、状態と操作の組み合わせひとつの結果である。
type outcome struct {
	state, operation string
	want             expectation
	code             int
	after            observation
	output           string
	problems         []string
}

// TestEveryOperationInEveryState は、状態と操作のすべての組み合わせを実行し、期待と比べる。
func TestEveryOperationInEveryState(t *testing.T) {
	m := qaMachine(t)
	installSSHC(t, m)
	var outcomes []outcome
	t.Cleanup(func() {
		resetMachine(t, m)
		writeReport(t, outcomes)
	})
	for _, state := range states {
		for _, operation := range operations {
			t.Run(state.name+"/"+operation.name, func(t *testing.T) {
				want, known := expectations[state.name][operation.name]
				if !known {
					t.Fatal("no expectation is written for this combination")
				}
				resetMachine(t, m)
				state.prepare(t, m)
				done := m.tester(t, operation.script)
				result := outcome{
					state: state.name, operation: operation.name, want: want,
					code: done.code, after: observe(t, m), output: done.output,
				}
				result.problems = result.differences()
				outcomes = append(outcomes, result)
				for _, problem := range result.problems {
					t.Error(problem)
				}
				if len(result.problems) > 0 {
					t.Logf("output:\n%s", done.output)
				}
			})
		}
	}
}

// differences は、結果が期待と違う点を並べる。
func (o outcome) differences() []string {
	var problems []string
	if o.code != o.want.code {
		problems = append(problems, fmt.Sprintf("exit code = %d, want %d", o.code, o.want.code))
	}
	if o.after.owner != o.want.owner {
		problems = append(problems, fmt.Sprintf("engine owner = %s, want %s", o.after.owner, o.want.owner))
	}
	if !slices.Contains(strings.Split(o.want.unit, "|"), o.after.unit) {
		problems = append(problems, fmt.Sprintf("unit = %s, want %s", o.after.unit, o.want.unit))
	}
	if !slices.Contains(strings.Split(o.want.definition, "|"), o.after.definition) {
		problems = append(problems, fmt.Sprintf("definition = %s, want %s", o.after.definition, o.want.definition))
	}
	if o.want.says != "" && !strings.Contains(o.output, o.want.says) {
		problems = append(problems, fmt.Sprintf("output does not say %q", o.want.says))
	}
	return problems
}

// writeReport は、結果の一覧を SSHC_QA_REPORT のファイルに Markdown の表で書く。
func writeReport(t *testing.T, outcomes []outcome) {
	t.Helper()
	path := os.Getenv("SSHC_QA_REPORT")
	if path == "" {
		return
	}
	var report strings.Builder
	different := 0
	report.WriteString("| 状態 | 操作 | 期待（終了コード・エンジン・unit・定義） | 結果 | 期待と違う点 |\n|---|---|---|---|---|\n")
	for _, o := range outcomes {
		if len(o.problems) > 0 {
			different++
		}
		fmt.Fprintf(&report, "| %s | %s | %d・%s・%s・%s | %d・%s・%s・%s | %s |\n",
			o.state, o.operation, o.want.code, o.want.owner, o.want.unit, o.want.definition,
			o.code, o.after.owner, o.after.unit, o.after.definition, strings.Join(o.problems, "; "))
	}
	fmt.Fprintf(&report, "\n%d 件を実行し、%d 件が期待と違った。\n", len(outcomes), different)
	if err := os.WriteFile(path, []byte(report.String()), 0o644); err != nil {
		t.Errorf("write the report: %v", err)
	}
}
