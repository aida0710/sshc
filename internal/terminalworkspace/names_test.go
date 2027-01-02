package terminalworkspace

import (
	"errors"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"

	"sshc/internal/platform/windowsacl/acltest"
)

func TestANameAnotherWorkspaceHasIsRefusedOnCreateAndRename(t *testing.T) {
	// 画面（web/src/rules/duplicateNames.ts）も同じ名前と見なす。
	for _, entered := range []string{"Ops", "ops", "  OPS  ", "メイン", "main", "エージェント", "Agents"} {
		t.Run(entered, func(t *testing.T) {
			service, _ := newService(t)
			if _, err := service.Create("Ops", false); err != nil {
				t.Fatal(err)
			}
			other, err := service.Create("学習", false)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := service.Create(entered, false); !errors.Is(err, ErrNameExists) {
				t.Errorf("Create = %v, want ErrNameExists", err)
			}
			if _, err := service.Update(other.ID, Change{Name: &entered}); !errors.Is(err, ErrNameExists) {
				t.Errorf("Update = %v, want ErrNameExists", err)
			}
			if got := namesOf(t, service); !slices.Equal(got, []string{"", "Ops", "学習", ""}) {
				t.Errorf("names after the refusals = %q", got)
			}
		})
	}
}

func TestAWorkspaceCanTakeItsOwnNameInAnotherCase(t *testing.T) {
	service, _ := newService(t)
	created, err := service.Create("ops", false)
	if err != nil {
		t.Fatal(err)
	}
	for id, name := range map[string]string{created.ID: "Ops", DefaultID: "メイン"} {
		updated, err := service.Update(id, Change{Name: &name})
		if err != nil || updated.Name != name {
			t.Errorf("Update(%s, %q) = %+v, %v", id, name, updated, err)
		}
	}
}

func TestABuiltInNameStaysTakenAfterTheBuiltInWorkspaceIsRenamed(t *testing.T) {
	service, _ := newService(t)
	renamed := "仕事"
	if _, err := service.Update(DefaultID, Change{Name: &renamed}); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Create("Main", false); !errors.Is(err, ErrNameExists) {
		t.Fatalf("Create = %v, want ErrNameExists", err)
	}
}

// sharedNames は、同じ名前を断る前に保存された、名前の重なったワークスペースである。
const sharedNames = `{"schemaVersion":3,"workspaces":[
	{"id":"default","name":"仕事","hidden":false},
	{"id":"w1","name":"Ops","hidden":false},
	{"id":"w2","name":"Ops","hidden":false},
	{"id":"w3","name":"メイン","hidden":false},
	{"id":"w4","name":"ops\u202edunlin","hidden":false}
]}`

func TestAWorkspaceSavedWithASharedNameKeepsItUntilItIsRenamed(t *testing.T) {
	service, path := newService(t)
	acltest.WritePrivateFile(t, path, []byte(sharedNames))
	hidden := true
	for id, saved := range map[string]string{"w2": "Ops", "w3": "メイン", "w4": "ops\u202edunlin"} {
		// 画面は、名前を変えずに確定しても名前を送る。
		updated, err := service.Update(id, Change{Name: &saved, Hidden: &hidden})
		if err != nil || updated.Name != saved || !updated.Hidden {
			t.Errorf("Update(%s) with its saved name = %+v, %v", id, updated, err)
		}
	}
	shared, free := "ops", "dunlin"
	if _, err := service.Update("w3", Change{Name: &shared}); !errors.Is(err, ErrNameExists) {
		t.Errorf("renaming to a shared name = %v, want ErrNameExists", err)
	}
	if _, err := service.Update("w2", Change{Name: &free}); err != nil {
		t.Errorf("renaming to a free name = %v", err)
	}
}

func TestABuiltInWorkspaceGoesBackToItsDefaultNameEvenIfAnotherWorkspaceHasIt(t *testing.T) {
	service, path := newService(t)
	acltest.WritePrivateFile(t, path, []byte(sharedNames))
	empty := ""
	updated, err := service.Update(DefaultID, Change{Name: &empty})
	if err != nil || updated.Name != "" {
		t.Fatalf("Update = %+v, %v", updated, err)
	}
}

func namesOf(t *testing.T, service *Service) []string {
	t.Helper()
	workspaces, err := service.List()
	if err != nil {
		t.Fatal(err)
	}
	names := make([]string, 0, len(workspaces))
	for _, workspace := range workspaces {
		names = append(names, workspace.Name)
	}
	return names
}

// workspaceNameEntry は、画面の文言のファイルから組み込みのワークスペースの名前の行を読む。
var workspaceNameEntry = regexp.MustCompile(`^\s*"workspace\.(defaultName|agentsName)":\s*(".*"),$`)

func TestBuiltInDisplayNamesMatchTheWebCatalogs(t *testing.T) {
	idOfKey := map[string]string{"defaultName": DefaultID, "agentsName": AgentsID}
	shown := map[string][]string{}
	for _, catalog := range []string{"en.ts", "ja.ts"} {
		contents, err := os.ReadFile("../../web/src/i18n/messages/" + catalog)
		if err != nil {
			t.Fatal(err)
		}
		for line := range strings.SplitSeq(string(contents), "\n") {
			match := workspaceNameEntry.FindStringSubmatch(line)
			if match == nil {
				continue
			}
			name, err := strconv.Unquote(match[2])
			if err != nil {
				t.Fatalf("%s: %s: %v", catalog, line, err)
			}
			shown[idOfKey[match[1]]] = append(shown[idOfKey[match[1]]], name)
		}
	}
	for id, names := range builtInDisplayNames {
		if !slices.Equal(shown[id], names) {
			t.Errorf("%s: the screen shows %q, sshc knows %q", id, shown[id], names)
		}
	}
	if len(shown) != len(builtInDisplayNames) {
		t.Errorf("the screen names built-in workspaces %v, sshc knows %v", shown, builtInDisplayNames)
	}
}
