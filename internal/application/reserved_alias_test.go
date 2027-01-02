package application

import (
	"errors"
	"testing"

	"sshc/internal/config"
)

func TestCreateConnectionRefusesTheNameOfAFixedSFTPRouteWithoutWriting(t *testing.T) {
	harness := newConnectionCreateHarness(t)
	before := readFile(t, harness.workspace, "config")
	request := keyCreateRequest(t, harness)
	request.Alias = "media"
	request.Group = ""

	if _, err := harness.service.CreateConnection(harness.inventory, request); !errors.Is(err, ErrReservedAlias) {
		t.Fatalf("CreateConnection = %v, want ErrReservedAlias", err)
	}
	if after := readFile(t, harness.workspace, "config"); after != before {
		t.Errorf("the entry config changed:\n%s", after)
	}
}

func TestRenameAndDuplicateRefuseTheNameOfAFixedSFTPRoute(t *testing.T) {
	const source = "Host bastion\n\tUser ops\n"
	file := config.Parse([]byte(source))
	block, ok := FindHostBlock(file, "bastion")
	if !ok {
		t.Fatal("fixture has no bastion block")
	}
	if err := RenameHostAlias(file, block, "bastion", "local"); !errors.Is(err, ErrReservedAlias) {
		t.Errorf("RenameHostAlias = %v, want ErrReservedAlias", err)
	}
	if err := DuplicateHostBlock(file, "bastion", "media"); !errors.Is(err, ErrReservedAlias) {
		t.Errorf("DuplicateHostBlock = %v, want ErrReservedAlias", err)
	}
	if got := string(file.Render()); got != source {
		t.Errorf("render = %q, want the file as it was", got)
	}
}

// 手で書いた設定にある接続先は、名前が固定のルートと重なっていても、接続と編集の相手として通る。
func TestAConnectionThatAlreadyHasTheNameOfAFixedSFTPRouteIsStillAccepted(t *testing.T) {
	for _, alias := range []string{"local", "media"} {
		if err := ValidateAlias(alias); err != nil {
			t.Errorf("ValidateAlias(%q) = %v, want nil", alias, err)
		}
	}
}
