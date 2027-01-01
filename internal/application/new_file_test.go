package application

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const newFileContents = "# created by sshc\n"

func newFileRequest(path string) EditRequest {
	return EditRequest{Kind: EditFileRaw, Path: path, Raw: newFileContents, NewFile: true}
}

func Test無いフォルダの中に新しいファイルを作ると途中のフォルダもまとめて作る(t *testing.T) {
	for _, path := range []string{"drafts/30-lab.conf", "sites/lab/30-lab.conf"} {
		t.Run(path, func(t *testing.T) {
			service, root := newFileOpsService(t)

			if _, err := service.Save(newFileRequest(path)); err != nil {
				t.Fatalf("Save = %v", err)
			}

			if got := readWorkspace(t, root, path); got != newFileContents {
				t.Errorf("%s = %q, want %q", path, got, newFileContents)
			}
		})
	}
}

func Test新しいファイルの名前が既にあると中身を変えずに同じ名前があると断る(t *testing.T) {
	service, root := newFileOpsService(t)
	if err := os.WriteFile(filepath.Join(root, "empty.conf"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	key := writePrivateKey(t, filepath.Join(root, "work", "deploy.conf"))
	lon := readWorkspace(t, root, "work/lon.conf")

	for _, path := range []string{"work/lon.conf", "empty.conf", "work/deploy.conf", "work"} {
		if _, err := service.Save(newFileRequest(path)); !errors.Is(err, ErrDestinationExists) {
			t.Errorf("Save(%s) = %v, want ErrDestinationExists", path, err)
		}
	}

	for path, want := range map[string]string{"work/lon.conf": lon, "empty.conf": "", "work/deploy.conf": key} {
		if got := readWorkspace(t, root, path); got != want {
			t.Errorf("%s was changed", path)
		}
	}
}

func Test途中がファイルのパスにはファイルもフォルダも作れずフォルダではないと断る(t *testing.T) {
	service, root := newFileOpsService(t)
	lon := readWorkspace(t, root, "work/lon.conf")

	for _, path := range []string{"work/lon.conf/new.conf", "work/lon.conf/deep/new.conf"} {
		for _, request := range []EditRequest{
			newFileRequest(path),
			{Kind: EditFileRename, Path: "work/lon.conf", Base: lon, DestinationPath: path},
			{Kind: EditDirectoryCreate, Path: path},
		} {
			if _, err := service.Save(request); !errors.Is(err, ErrNotDirectory) {
				t.Errorf("Save(%s %s) = %v, want ErrNotDirectory", request.Kind, path, err)
			}
		}
	}
}

func Test既にあるフォルダの名前へファイルの名前を変えると同じ名前があると断る(t *testing.T) {
	service, root := newFileOpsService(t)
	lon := readWorkspace(t, root, "work/lon.conf")

	_, err := service.Save(EditRequest{Kind: EditFileRename, Path: "work/lon.conf", Base: lon, DestinationPath: "work"})

	if !errors.Is(err, ErrDestinationExists) {
		t.Fatalf("Save = %v, want ErrDestinationExists", err)
	}
}

// 計画を通った名前が、書く途中の一時ファイルや控えの名前の長さで落ちると、中断した変更が残る。
func Test名前の長さの上限ちょうどの新しいファイルも作れる(t *testing.T) {
	const longestName = 255
	service, root := newFileOpsService(t)
	path := "conf.d/" + strings.Repeat("a", longestName-len(".conf")) + ".conf"

	if _, err := service.Save(newFileRequest(path)); err != nil {
		t.Fatalf("Save = %v", err)
	}

	if got := readWorkspace(t, root, path); got != newFileContents {
		t.Errorf("contents = %q, want %q", got, newFileContents)
	}
}
