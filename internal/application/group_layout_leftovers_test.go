package application

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestDeleteGroup空のファイルは運ばずに消すので同じ名前の空のファイルがあっても続けて削除できる(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "lab", "office")
	writeGroupFile(t, workspace, "lab", "config.conf", "")
	writeGroupFile(t, workspace, "office", "config.conf", "\n")

	for _, name := range []string{"lab", "office"} {
		result, err := service.DeleteGroup(keyInventory(t, workspace), GroupDeleteRequest{Name: name, Destination: ""})
		if err != nil {
			t.Fatalf("DeleteGroup(%s) = %v", name, err)
		}
		for _, notice := range result.Preview.Notices {
			if notice.Code == NoticeGroupFileUnreached {
				t.Errorf("an empty file was carried out of %s: %#v", name, notice)
			}
		}
		if _, err := os.Lstat(filepath.Join(workspace.Root(), "connections", name)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("the folder of %s is still there (Lstat error = %v)", name, err)
		}
	}
	assertFileGone(t, workspace, "connections/config.conf")
	assertNoNotice(t, service, NoticeGroupFileUnreached)
}

func TestDeleteGroup接続先を移したあとの空のファイルが残っていても移した先のグループへ削除できる(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "lab", "office")
	writeGroupFile(t, workspace, "lab", "r100.conf", "")
	writeGroupFile(t, workspace, "lab", "pelican.conf", "Host pelican\n\tHostName 203.0.113.22\n")
	const moved = "Host r100\n\tHostName 203.0.113.20\n"
	writeGroupFile(t, workspace, "office", "r100.conf", moved)

	if _, err := service.DeleteGroup(keyInventory(t, workspace), GroupDeleteRequest{Name: "lab", Destination: "office"}); err != nil {
		t.Fatalf("DeleteGroup = %v", err)
	}

	if got := readFile(t, workspace, "connections/office/r100.conf"); got != moved {
		t.Errorf("the connection already in the destination = %q, want it untouched", got)
	}
	if got := readFile(t, workspace, "connections/office/pelican.conf"); got == "" {
		t.Error("the group's connection did not move to the destination")
	}
	assertFileGone(t, workspace, "connections/lab/r100.conf")
}

func TestDeleteGroup中身のある同じ名前のファイルがあるとどのファイルかを添えて断り何も変えない(t *testing.T) {
	collisions := map[string]struct {
		files       map[string]string
		declared    []string
		deleted     string
		destination string
		collidesAt  string
	}{
		"移動先のグループに同じ名前のファイルがある": {
			declared: []string{"lab", "office"},
			files: map[string]string{
				"lab/r100.conf":    "Host r100\n\tHostName 203.0.113.20\n",
				"office/r100.conf": "Host r100-office\n\tHostName 203.0.113.40\n",
			},
			deleted: "lab", destination: "office", collidesAt: "connections/office/r100.conf",
		},
		"子のグループ2つが同じ名前のファイルを持つ": {
			declared: []string{"home", "home/a", "home/b", "office"},
			files: map[string]string{
				"home/a/mirage.conf": "Host mirage-a\n\tHostName 203.0.113.30\n",
				"home/b/mirage.conf": "Host mirage-b\n\tHostName 203.0.113.31\n",
			},
			deleted: "home", destination: "office", collidesAt: "connections/office/mirage.conf",
		},
	}
	for name, collision := range collisions {
		t.Run(name, func(t *testing.T) {
			service, workspace := newTestService(t)
			declareGroup(t, service, collision.declared...)
			for relative, contents := range collision.files {
				writeGroupFile(t, workspace, filepath.ToSlash(filepath.Dir(relative)), filepath.Base(relative), contents)
			}

			_, err := service.DeleteGroup(keyInventory(t, workspace), GroupDeleteRequest{Name: collision.deleted, Destination: collision.destination})

			var refused *GroupFileCollisionError
			if !errors.As(err, &refused) || refused.Path != collision.collidesAt {
				t.Fatalf("DeleteGroup error = %v, want a collision at %s", err, collision.collidesAt)
			}
			for relative, contents := range collision.files {
				if got := readFile(t, workspace, "connections/"+relative); got != contents {
					t.Errorf("%s = %q, want it untouched", relative, got)
				}
			}
		})
	}
}
