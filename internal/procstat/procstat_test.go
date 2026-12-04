package procstat_test

import (
	"testing"

	"sshc/internal/procstat"
)

func TestFieldsAfterANameWithParenthesesAndSpacesAreReadByTheirNumber(t *testing.T) {
	// pid 4242、グループ 4300、ターミナルの前面のグループ 4310、開始 12345 のプロセス。名前に括弧と空白を含む。
	line := "4242 (my (odd) cmd) S 1 4300 4242 34816 4310 4194304 100 0 0 0 0 0 0 0 20 0 1 0 12345 2000000 100 0\n"
	stat, ok := procstat.Parse(line)
	if !ok || stat.Name != "my (odd) cmd" {
		t.Fatalf("Parse() = %+v, %v", stat, ok)
	}
	if stat.Field(procstat.ProcessGroup) != "4300" || stat.Field(procstat.TerminalForegroundGroup) != "4310" || stat.Field(procstat.StartTime) != "12345" {
		t.Fatalf("group %q, foreground group %q, start %q", stat.Field(procstat.ProcessGroup), stat.Field(procstat.TerminalForegroundGroup), stat.Field(procstat.StartTime))
	}
}

func TestACutOffLineIsNotRead(t *testing.T) {
	for _, line := range []string{"4242 (sleep) S 1", "4242 sleep S 1 4300", ""} {
		if stat, ok := procstat.Parse(line); ok {
			t.Fatalf("Parse(%q) = %+v, want it refused", line, stat)
		}
	}
}
