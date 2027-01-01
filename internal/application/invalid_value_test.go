package application

import (
	"slices"
	"testing"

	"sshc/internal/config"
)

// 値の誤りは知らせるだけで、保存は断らない。断ると、その行を直すまで、ほかの接続先も直せなくなる。
func TestOpenSSHが読めない値は保存したあとに知らせほかの保存は断らない(t *testing.T) {
	service, workspace := newTestService(t)
	const broken = "Host dunlin\n\tPort abc\n"
	entry := readWorkspace(t, workspace.Root(), entryFileName)
	if _, err := service.Save(EditRequest{Kind: EditFileRaw, Path: entryFileName, Base: entry, Raw: broken}); err != nil {
		t.Fatalf("Save(the value) = %v", err)
	}

	overview, err := service.Overview()
	if err != nil {
		t.Fatal(err)
	}
	reported := slices.ContainsFunc(overview.Diagnostics, func(diagnostic DiagnosticView) bool {
		return diagnostic.Code == config.DiagnosticInvalidValue && diagnostic.Line == 2 && diagnostic.Detail == "Port"
	})
	if !reported {
		t.Errorf("diagnostics = %#v, want the Port line", overview.Diagnostics)
	}
	if _, err := service.Save(EditRequest{
		Kind: EditFileRaw, Path: entryFileName, Base: broken, Raw: broken + "Host pelican\n\tHostName 192.0.2.7\n",
	}); err != nil {
		t.Errorf("Save(another connection) = %v", err)
	}
}
