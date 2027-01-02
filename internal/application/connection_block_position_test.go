package application

import (
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/config"
	"sshc/internal/storage"
)

// wildcardDefaults は、どの接続先にも効くユーザー名を、ssh_config の普通の書き方でファイルの最後に置いたものである。
const wildcardDefaults = "# どの接続先にも使う\nHost *\n\tUser bob\n"

func writeEntry(t *testing.T, workspace *storage.Workspace, contents string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(workspace.Root(), entryFileName), []byte(contents), 0o600); err != nil {
		t.Fatal(err)
	}
}

// assertConnectsAsAlice は、接続先 alias のユーザー名が、wildcardDefaults の bob ではなく、接続先に指定した alice に
// なることを確かめる。
func assertConnectsAsAlice(t *testing.T, service *Service, alias string) {
	t.Helper()
	values, err := service.ResolveConnection(alias)
	if err != nil {
		t.Fatal(err)
	}
	if got := values.First("user"); got != "alice" {
		t.Errorf("User of %s = %q, want alice", alias, got)
	}
}

func TestDuplicate最後にHostのワイルドカードがあっても元と同じ値になる(t *testing.T) {
	service, workspace := newTestService(t)
	const original = "# 踏み台\nHost mirage\n\tHostName 203.0.113.10\n\tUser alice\n"
	source := original + "\n" + wildcardDefaults
	writeEntry(t, workspace, source)

	if _, err := service.Save(EditRequest{
		Kind: EditDuplicate, Path: entryFileName, Base: source, Alias: "mirage", NewAlias: "r100",
	}); err != nil {
		t.Fatal(err)
	}

	assertConnectsAsAlice(t, service, "r100")
	want := original + "\n# 踏み台\nHost r100\n\tHostName 203.0.113.10\n\tUser alice\n\n" + wildcardDefaults
	if got := readFile(t, workspace, entryFileName); got != want {
		t.Errorf("config =\n%q\nwant\n%q", got, want)
	}
}

func TestMoveグループなしへ移しても接続先のユーザー名は変わらない(t *testing.T) {
	service, workspace := newTestService(t)
	writeEntry(t, workspace, wildcardDefaults)
	declareGroup(t, service, "work")
	const contents = "Host r100\n\tHostName 203.0.113.20\n\tUser alice\n"
	path := writeGroupFile(t, workspace, "work", "r100.conf", contents)
	assertConnectsAsAlice(t, service, "r100")

	if _, err := service.Save(EditRequest{
		Kind: EditMove, Path: path, Base: contents, Alias: "r100",
		DestinationPath: entryFileName, DestinationBase: readFile(t, workspace, entryFileName),
	}); err != nil {
		t.Fatal(err)
	}

	assertConnectsAsAlice(t, service, "r100")
	// 生成領域の中に入ると、次にグループを保存したときに消える。
	declareGroup(t, service, "work", "lab")
	assertConnectsAsAlice(t, service, "r100")
}

func TestCreateConnection最後にHostのワイルドカードがあっても入力した値でつながる(t *testing.T) {
	harness := newConnectionCreateHarness(t)
	writeEntry(t, harness.workspace, connectionCreateConfig+"\n"+wildcardDefaults)
	request := askOnConnectRequest()
	request.User = "alice"

	if _, err := harness.service.CreateConnection(harness.inventory, request); err != nil {
		t.Fatal(err)
	}

	assertConnectsAsAlice(t, harness.service, request.Alias)
	want := connectionCreateConfig + "\nHost lab-node\n\tHostName 203.0.113.20\n\tUser alice\n\tPort 22\n\n" + wildcardDefaults
	if got := readFile(t, harness.workspace, entryFileName); got != want {
		t.Errorf("config =\n%q\nwant\n%q", got, want)
	}
}

// 作るブロックは `Host *` などの上に入るので、空欄のポートを 22 と書くと、そこに書いた Port が効かなくなる。
func TestCreateConnectionポートが空欄ならほかのブロックのPortでつながる(t *testing.T) {
	for _, test := range []struct {
		name     string
		settings string
		port     *int
		want     string
	}{
		{name: "ワイルドカードのPort", settings: "Host *\n\tPort 2222\n", want: "2222"},
		{name: "HostNameで決まるMatchのPort", settings: "Match host 203.0.113.20\n\tPort 2222\n", want: "2222"},
		{name: "効かないブロックのPort", settings: "Host *.example.com\n\tPort 2222\n", want: "22"},
		{name: "22を入力したとき", settings: "Host *\n\tPort 2222\n", port: pointerTo(22), want: "22"},
	} {
		t.Run(test.name, func(t *testing.T) {
			harness := newConnectionCreateHarness(t)
			writeEntry(t, harness.workspace, connectionCreateConfig+"\n"+test.settings)
			request := askOnConnectRequest()
			request.Port = test.port

			if _, err := harness.service.CreateConnection(harness.inventory, request); err != nil {
				t.Fatal(err)
			}

			if got := connectedTarget(t, harness, request.Alias).Port; got != test.want {
				t.Errorf("port = %s, want %s\n%s", got, test.want, readFile(t, harness.workspace, entryFileName))
			}
		})
	}
}

func TestInsertConnectionBlock接続先に効くブロックの上に入れる(t *testing.T) {
	const added = "Host r100\n\tUser alice\n"
	for _, test := range []struct{ name, source, want string }{
		{
			name:   "効かないワイルドカードの下の末尾",
			source: "Host *.example.com\n\tUser bob\n",
			want:   "Host *.example.com\n\tUser bob\n\n" + added,
		},
		{
			name:   "否定で外れるブロックの下の末尾",
			source: "Host * !r100\n\tUser bob\n",
			want:   "Host * !r100\n\tUser bob\n\n" + added,
		},
		{
			name:   "Matchの上",
			source: "Host mirage\n\tUser carol\n\nMatch all\n\tUser bob\n",
			want:   "Host mirage\n\tUser carol\n\n" + added + "\nMatch all\n\tUser bob\n",
		},
		{
			name:   "生成領域のすぐ下",
			source: RegionStartMarker + "\nInclude groups.sshc.conf\n" + RegionEndMarker + "\nHost *\n\tUser bob\n",
			want: RegionStartMarker + "\nInclude groups.sshc.conf\n" + RegionEndMarker + "\n\n" +
				added + "\nHost *\n\tUser bob\n",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			file := config.Parse([]byte(test.source))
			insertConnectionBlock(file, config.Parse([]byte(added)).Lines)
			if got := string(file.Render()); got != test.want {
				t.Errorf("render =\n%q\nwant\n%q", got, test.want)
			}
		})
	}
}
