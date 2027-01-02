package app

import (
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"sshc/internal/application"
	"sshc/internal/secret/secrettest"
	"sshc/internal/snippets"
)

const (
	routedPassword = "edge-password"
	routedCommand  = "cd /srv/app"
	entryHosts     = "Host bastion\n\tHostName jump.example\n\tUser ops\n\nHost gateway.example\n\tUser ops\n"
	labHosts       = "Host edge\n\tHostName edge.example\n"
	labFile        = "connections/lab/10-edge.conf"
)

// routedEngine は、グループ lab の接続先 edge に、パスワードと起動スニペットを割り当てたエンジンである。
// どちらの割り当ても、接続が使うのと同じ解決で行き先に結び付く。
type routedEngine struct {
	*engineServices
	entry string
}

func newRoutedEngine(t *testing.T, labSettings ...application.Setting) routedEngine {
	t.Helper()
	services, err := newEngineServices(Dependencies{Home: t.TempDir(), Random: rand.Reader})
	if err != nil {
		t.Fatal(err)
	}
	if err := services.vault.Initialise(""); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(services.vault.Lock)
	writeSSHConfig(t, services, entryHosts)
	engine := routedEngine{engineServices: services}
	engine.saveGroups(t, labGroups(labSettings...), nil)
	engine.write(t, labFile, labHosts)
	// 一覧に入った接続先の Host 行を、生成するグループの設定へ反映する。
	engine.saveGroups(t, labGroups(labSettings...), labGroups(labSettings...))
	engine.entry = engine.read(t, "config")

	snippet, err := services.snippets.Create(snippets.Draft{Name: "app", Command: routedCommand})
	if err != nil {
		t.Fatal(err)
	}
	for _, alias := range []string{"edge", "gateway.example"} {
		if err := services.snippets.SetStartup(alias, snippet.ID, nil); err != nil {
			t.Fatal(err)
		}
		binding, err := services.config.PasswordBinding(alias)
		if err != nil {
			t.Fatal(err)
		}
		if err := secrettest.StoreDedicatedPassword(services.vault, services.transactions, secrettest.DedicatedPassword{
			Alias: alias, Password: routedPassword, Binding: binding,
		}); err != nil {
			t.Fatal(err)
		}
	}
	return engine
}

func labGroups(settings ...application.Setting) []application.GroupMetadata {
	return []application.GroupMetadata{{Name: "lab", Settings: settings}, {Name: "office"}}
}

func (engine routedEngine) saveGroups(t *testing.T, groups, base []application.GroupMetadata) {
	t.Helper()
	if _, err := engine.config.SaveWithSecrets(application.EditRequest{
		Kind: application.EditGroups, Groups: groups, GroupsBase: base,
	}); err != nil {
		t.Fatal(err)
	}
}

func (engine routedEngine) write(t *testing.T, relative, contents string) {
	t.Helper()
	path := filepath.Join(engine.workspace.Root(), filepath.FromSlash(relative))
	if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
		t.Fatal(err)
	}
}

func (engine routedEngine) read(t *testing.T, relative string) string {
	t.Helper()
	contents, err := os.ReadFile(filepath.Join(engine.workspace.Root(), filepath.FromSlash(relative)))
	if err != nil {
		t.Fatal(err)
	}
	return string(contents)
}

// connectionUses は、今 alias へ接続したときに、保存済みのパスワードと起動スニペットが使われるかを返す。
func (engine routedEngine) connectionUses(t *testing.T, alias string) (password, startup bool) {
	t.Helper()
	target, err := engine.ssh.target(alias)
	if err != nil {
		t.Fatal(err)
	}
	saved, password := storedPassword(engine.vault)(target)
	if password && saved != routedPassword {
		t.Fatalf("the password of %s = %q", alias, saved)
	}
	_, err = engine.snippets.PrepareStartup(alias)
	if err != nil && !errors.Is(err, snippets.ErrStartupDestinationChanged) {
		t.Fatal(err)
	}
	return password, err == nil
}

// routeEdit は、接続先の行き先を変える操作 1 つである。answer を付けて送る。
type routeEdit struct {
	settings []application.Setting
	// prepare は、操作の前に済ませておく変更である。nil なら無い。
	prepare func(t *testing.T, engine routedEngine)
	alias   string
	after   []string
	save    func(engine routedEngine, answer *application.AuthenticationRouteConfirmation) error
}

func (edit routeEdit) engine(t *testing.T) routedEngine {
	t.Helper()
	engine := newRoutedEngine(t, edit.settings...)
	if edit.prepare != nil {
		edit.prepare(t, engine)
	}
	return engine
}

// createRelay は、設定に無い名前のまま踏み台にしている relay を、接続先として作る操作である。
func createRelay(authentication application.CreateAuthentication) routeEdit {
	return routeEdit{
		settings: []application.Setting{{Keyword: "ProxyJump", Values: []string{"relay"}}},
		alias:    "edge", after: []string{"ops@relay.example:22", "@edge.example:22"},
		save: func(engine routedEngine, answer *application.AuthenticationRouteConfirmation) error {
			_, err := engine.config.CreateConnection(nil, application.CreateConnectionRequest{
				Alias: "relay", HostName: "relay.example", User: "ops",
				Authentication: authentication, AuthenticationRoutes: answer,
			})
			return err
		},
	}
}

var routeEdits = map[string]routeEdit{
	"踏み台に書いてある名前の接続先を作る": createRelay(application.CreateAuthentication{Kind: application.CreateAuthenticationAskOnConnect}),
	"踏み台に書いてある名前の接続先をパスワードと一緒に作る": createRelay(application.CreateAuthentication{
		Kind: application.CreateAuthenticationDedicatedPassword, Password: "relay-password",
	}),
	"ファイルを履歴の中身に戻す": {
		alias: "edge", after: []string{"@edge.example:22"},
		prepare: func(t *testing.T, engine routedEngine) {
			withUser := func(answer *application.AuthenticationRouteConfirmation) error {
				_, err := engine.config.SaveWithSecrets(application.EditRequest{
					Kind: application.EditFileRaw, Path: labFile, Base: labHosts, Raw: labHosts + "\tUser root\n",
					AuthenticationRoutes: answer,
				})
				return err
			}
			changes := refusedRoutes(t, withUser(nil))
			if err := withUser(&application.AuthenticationRouteConfirmation{
				Answer: application.RouteAnswerKeep, Digest: changes.Digest,
			}); err != nil {
				t.Fatal(err)
			}
		},
		save: func(engine routedEngine, answer *application.AuthenticationRouteConfirmation) error {
			history, err := engine.config.History()
			if err != nil {
				return err
			}
			_, err = engine.config.Restore(application.RestoreRequest{
				TransactionID: history[0].ID, Path: labFile, AuthenticationRoutes: answer,
			})
			return err
		},
	},
	"踏み台を付ける": {
		alias: "edge", after: []string{"ops@jump.example:22", "@edge.example:22"},
		save: func(engine routedEngine, answer *application.AuthenticationRouteConfirmation) error {
			_, err := engine.config.SaveWithSecrets(application.EditRequest{
				Kind: application.EditHostFields, Path: labFile, Base: labHosts, Alias: "edge",
				Fields:               []application.FieldEdit{{Action: application.ActionAdd, Keyword: "ProxyJump", Values: []string{"bastion"}}},
				AuthenticationRoutes: answer,
			})
			return err
		},
	},
	"グループの既定のユーザー名を変える": {
		alias: "edge", after: []string{"deploy@edge.example:22"},
		save: func(engine routedEngine, answer *application.AuthenticationRouteConfirmation) error {
			_, err := engine.config.SaveWithSecrets(application.EditRequest{
				Kind: application.EditGroups, GroupsBase: labGroups(),
				Groups:               labGroups(application.Setting{Keyword: "User", Values: []string{"deploy"}}),
				AuthenticationRoutes: answer,
			})
			return err
		},
	},
	"踏み台にしている接続先のアドレスを変える": {
		settings: []application.Setting{{Keyword: "ProxyJump", Values: []string{"bastion"}}},
		alias:    "edge", after: []string{"ops@jump2.example:22", "@edge.example:22"},
		save: func(engine routedEngine, answer *application.AuthenticationRouteConfirmation) error {
			_, err := engine.config.UpdateConnection(nil, application.UpdateConnectionRequest{
				Identity:             application.HostIdentity{Path: "config", Alias: "bastion"},
				Base:                 engine.entry,
				HostName:             &application.ConnectionStringChange{Action: application.ConnectionChangeSet, Value: "jump2.example"},
				AuthenticationRoutes: answer,
			})
			return err
		},
	},
	"この接続先のアドレスを変える": {
		alias: "edge", after: []string{"@edge2.example:22"},
		save: func(engine routedEngine, answer *application.AuthenticationRouteConfirmation) error {
			_, err := engine.config.UpdateConnection(nil, application.UpdateConnectionRequest{
				Identity:             application.HostIdentity{Path: labFile, Alias: "edge"},
				Base:                 labHosts,
				HostName:             &application.ConnectionStringChange{Action: application.ConnectionChangeSet, Value: "edge2.example"},
				AuthenticationRoutes: answer,
			})
			return err
		},
	},
	"既定の踏み台の違うグループへ移す": {
		settings: []application.Setting{{Keyword: "ProxyJump", Values: []string{"bastion"}}},
		alias:    "edge", after: []string{"@edge.example:22"},
		save: func(engine routedEngine, answer *application.AuthenticationRouteConfirmation) error {
			_, err := engine.config.SaveWithSecrets(application.EditRequest{
				Kind: application.EditMoveHosts, DestinationGroup: "office",
				Hosts:                []application.HostIdentity{{Path: labFile, Alias: "edge"}},
				Bases:                []application.FileBase{{Path: labFile, Base: labHosts}},
				AuthenticationRoutes: answer,
			})
			return err
		},
	},
	"既定の踏み台のあるグループを削除する": {
		settings: []application.Setting{{Keyword: "ProxyJump", Values: []string{"bastion"}}},
		alias:    "edge", after: []string{"@edge.example:22"},
		save: func(engine routedEngine, answer *application.AuthenticationRouteConfirmation) error {
			inventory, err := engine.keys.Inventory()
			if err != nil {
				return err
			}
			_, err = engine.config.DeleteGroup(inventory, application.GroupDeleteRequest{
				Name: "lab", Destination: "office", AuthenticationRoutes: answer,
			})
			return err
		},
	},
	"ファイルの中身を直接書き換える": {
		alias: "edge", after: []string{"root@edge.example:2222"},
		save: func(engine routedEngine, answer *application.AuthenticationRouteConfirmation) error {
			_, err := engine.config.SaveWithSecrets(application.EditRequest{
				Kind: application.EditFileRaw, Path: labFile, Base: labHosts,
				Raw:                  labHosts + "\tUser root\n\tPort 2222\n",
				AuthenticationRoutes: answer,
			})
			return err
		},
	},
	"同じ名前の接続先のあるファイルをIncludeに追加する": {
		alias: "edge", after: []string{"root@edge.example:22"},
		prepare: func(t *testing.T, engine routedEngine) {
			engine.write(t, "draft.conf", "Host edge\n\tUser root\n")
		},
		save: func(engine routedEngine, answer *application.AuthenticationRouteConfirmation) error {
			_, err := engine.config.SaveWithSecrets(application.EditRequest{
				Kind: application.EditIncludeAdd, Path: "draft.conf", AuthenticationRoutes: answer,
			})
			return err
		},
	},
	"ホスト名を書いていない接続先の名前を変える": {
		alias: "gateway", after: []string{"ops@gateway:22"},
		save: func(engine routedEngine, answer *application.AuthenticationRouteConfirmation) error {
			_, err := engine.config.SaveWithSecrets(application.EditRequest{
				Kind: application.EditRename, Path: "config", Base: engine.entry,
				Alias: "gateway.example", NewAlias: "gateway", AuthenticationRoutes: answer,
			})
			return err
		},
	},
}

// refusedRoutes は、答えの無い保存が断られたときの一覧を返す。
func refusedRoutes(t *testing.T, err error) application.AuthenticationRouteChanges {
	t.Helper()
	var changed *application.AuthenticationRoutesChangedError
	if !errors.As(err, &changed) {
		t.Fatalf("saving without an answer = %v, want AuthenticationRoutesChangedError", err)
	}
	return changed.Changes
}

func TestASaveThatMovesTheDestinationOfSavedAssignmentsAsksBeforeWriting(t *testing.T) {
	for name, edit := range routeEdits {
		t.Run(name, func(t *testing.T) {
			engine := edit.engine(t)
			config, hosts := engine.read(t, "config"), engine.read(t, labFile)

			changes := refusedRoutes(t, edit.save(engine, nil))

			if len(changes.Connections) != 1 {
				t.Fatalf("connections whose destination moves = %#v, want one", changes.Connections)
			}
			change := changes.Connections[0]
			want := []application.AuthenticationRouteUse{application.RouteUsePassword, application.RouteUseStartupSnippet}
			if change.Alias != edit.alias || !slices.Equal(change.Uses, want) {
				t.Errorf("change = %#v, want %s with its password and startup snippet", change, edit.alias)
			}
			if !routeEndsWith(change.After, edit.after) || slices.Equal(change.Before, change.After) {
				t.Errorf("route %v → %v, want it to end at %v", change.Before, change.After, edit.after)
			}
			if engine.read(t, "config") != config || engine.read(t, labFile) != hosts {
				t.Error("the refused save wrote the configuration")
			}
		})
	}
}

// routeEndsWith は、route が want と同じ道筋かを返す。want の「@」で始まる所は、設定にユーザー名が無く、
// このマシンのログイン名が入るので比べない。
func routeEndsWith(route, want []string) bool {
	return slices.EqualFunc(route, want, func(step, expected string) bool {
		return step == expected || (expected[0] == '@' && len(step) > len(expected) && step[len(step)-len(expected):] == expected)
	})
}

func TestKeepingTheAssignmentsUsesThemAtTheNewDestination(t *testing.T) {
	for name, edit := range routeEdits {
		t.Run(name, func(t *testing.T) {
			engine := edit.engine(t)
			changes := refusedRoutes(t, edit.save(engine, nil))

			if err := edit.save(engine, &application.AuthenticationRouteConfirmation{
				Answer: application.RouteAnswerKeep, Digest: changes.Digest,
			}); err != nil {
				t.Fatal(err)
			}

			if password, startup := engine.connectionUses(t, edit.alias); !password || !startup {
				t.Errorf("at the new destination, password used = %v, startup snippet used = %v; want both", password, startup)
			}
		})
	}
}

func TestStoppingTheAssignmentsSavesWithoutUsingThem(t *testing.T) {
	for name, edit := range routeEdits {
		t.Run(name, func(t *testing.T) {
			engine := edit.engine(t)
			changes := refusedRoutes(t, edit.save(engine, nil))

			if err := edit.save(engine, &application.AuthenticationRouteConfirmation{
				Answer: application.RouteAnswerStop, Digest: changes.Digest,
			}); err != nil {
				t.Fatal(err)
			}

			if password, startup := engine.connectionUses(t, edit.alias); password || startup {
				t.Errorf("after stopping, password used = %v, startup snippet used = %v; want neither", password, startup)
			}
		})
	}
}

// 見せた一覧と違う行き先になる保存は、答えが付いていても書かない。新しい一覧を返して、もう一度確認させる。
func TestAnAnswerToAnotherListIsAskedAgain(t *testing.T) {
	engine := newRoutedEngine(t)
	shown := refusedRoutes(t, routeEdits["踏み台を付ける"].save(engine, nil))

	changes := refusedRoutes(t, routeEdits["ファイルの中身を直接書き換える"].save(engine, &application.AuthenticationRouteConfirmation{
		Answer: application.RouteAnswerKeep, Digest: shown.Digest,
	}))

	if changes.Digest == shown.Digest {
		t.Error("two different destinations share a digest")
	}
	if password, startup := engine.connectionUses(t, "edge"); !password || !startup {
		t.Error("the refused save touched the assignments")
	}
}

// 前から停止中の割り当ては、まとめての確認に入れない。入れると、見ていない前の変更まで承認したことになる。
func TestAnAssignmentThatWasAlreadyStoppedIsNotListed(t *testing.T) {
	engine := newRoutedEngine(t)
	engine.write(t, labFile, labHosts+"\tUser other\n")

	if _, err := engine.config.SaveWithSecrets(application.EditRequest{
		Kind: application.EditFileRaw, Path: labFile, Base: labHosts + "\tUser other\n", Raw: labHosts + "\tUser root\n",
	}); err != nil {
		t.Fatalf("saving a connection whose assignments are already stopped = %v", err)
	}

	if password, startup := engine.connectionUses(t, "edge"); password || startup {
		t.Error("a stopped assignment came back without a confirmation")
	}
}

// 行き先に関わらない変更と、接続先の削除は、確認を挟まない。
func TestSavesThatKeepTheDestinationAreNotInterrupted(t *testing.T) {
	engine := newRoutedEngine(t)

	if _, err := engine.config.SaveWithSecrets(application.EditRequest{
		Kind: application.EditComment, Path: labFile, Base: labHosts, Alias: "edge", Comment: "rack 3",
	}); err != nil {
		t.Errorf("a comment = %v", err)
	}
	commented := engine.read(t, labFile)
	if _, err := engine.config.SaveWithSecrets(application.EditRequest{
		Kind: application.EditDeleteHosts, Hosts: []application.HostIdentity{{Path: labFile, Alias: "edge"}},
		Bases: []application.FileBase{{Path: labFile, Base: commented}},
	}); err != nil {
		t.Errorf("a deletion = %v", err)
	}
}
