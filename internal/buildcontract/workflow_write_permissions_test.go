package buildcontract

import (
	"path/filepath"
	"testing"
)

// 書き込み権限を持つworkflowのうち、ほかの決まりが無いものは、どのjobがどこへ書けるかをここで検査する。
// releaseとpagesは、それぞれのテストがほかの決まりと一緒に検査する。
func TestWorkflowsGrantWritePermissionsOnlyToTheJobsThatPublish(t *testing.T) {
	publishesImage := map[string]string{"contents": "read", "packages": "write"}
	for file, writers := range map[string]map[string]map[string]string{
		// CodeQLの結果をCode scanningへ送る。
		"codeql.yml": {"analyze": {"contents": "read", "security-events": "write"}},
		// VPNのコンテナイメージをGHCRへ公開する。
		"vpn-image.yml": {"architecture": publishesImage, "manifest": publishesImage},
	} {
		t.Run(file, func(t *testing.T) {
			workflow, _ := readWorkflowFile(t, filepath.Join(workflowsDirectory(), file))
			for _, problem := range validateWorkflowPermissions(workflow, workflowPermissionContract{
				workflow: map[string]string{"contents": "read"},
				writers:  writers,
			}) {
				t.Error(problem)
			}
		})
	}
}
