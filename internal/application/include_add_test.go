package application

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

const includeAddFile = "drafts/30-lab.conf"

// newIncludeAddService は、~/.ssh/config が entry で、どの Include からも読まれない includeAddFile がある Service を返す。
func newIncludeAddService(t *testing.T, entry string) (*Service, string) {
	t.Helper()
	service, workspace := newTestService(t)
	writeUnder(t, workspace.Root(), map[string]string{
		entryFileName:  entry,
		includeAddFile: "Host dunlin\n\tHostName 192.0.2.6\n",
	})
	return service, workspace.Root()
}

func includeAddRequest(path string) EditRequest {
	return EditRequest{Kind: EditIncludeAdd, Path: path}
}

func TestIncludeに追加すると最初のブロックより上にIncludeの行が入る(t *testing.T) {
	const region = RegionStartMarker + "\n" + regionNote + "\nInclude connections/*.conf\n" + RegionEndMarker + "\n"
	for _, testCase := range []struct{ name, entry, want string }{
		{
			name:  "ブロックが無ければ前からあるディレクティブの下",
			entry: "Include conf.d/*.conf\nServerAliveInterval 30",
			want:  "Include conf.d/*.conf\nServerAliveInterval 30\nInclude drafts/30-lab.conf\n",
		},
		{
			name:  "HostがあればそのHostの上",
			entry: "Include conf.d/*.conf\nHost r100\n\tPort 2222\n",
			want:  "Include conf.d/*.conf\nInclude drafts/30-lab.conf\nHost r100\n\tPort 2222\n",
		},
		{
			name:  "MatchがあればそのMatchの上",
			entry: "Match all\n\tPort 2222\n",
			want:  "Include drafts/30-lab.conf\nMatch all\n\tPort 2222\n",
		},
		{
			name:  "コメントの付いたHostならコメントの上",
			entry: "# personal\n\n# the lab bastion\n# ask before changing\nHost r100\n",
			want:  "# personal\nInclude drafts/30-lab.conf\n\n# the lab bastion\n# ask before changing\nHost r100\n",
		},
		{
			name:  "前からあるIncludeとHostのあいだに空行があればIncludeの並びの続き",
			entry: "Include conf.d/*.conf\n\nHost r100\n",
			want:  "Include conf.d/*.conf\nInclude drafts/30-lab.conf\n\nHost r100\n",
		},
		{
			name:  "生成領域のすぐ下にHostがあれば生成領域とHostの間",
			entry: region + "Host r100\n",
			want:  region + "Include drafts/30-lab.conf\nHost r100\n",
		},
		{
			name:  "生成領域の下のHostにコメントが付いていれば生成領域とコメントの間",
			entry: region + "# the lab bastion\nHost r100\n",
			want:  region + "Include drafts/30-lab.conf\n# the lab bastion\nHost r100\n",
		},
		{
			name:  "生成領域でファイルが終われば生成領域の下",
			entry: region,
			want:  region + "Include drafts/30-lab.conf\n",
		},
		{
			name:  "生成領域がブロックの中にあってもブロックの上",
			entry: "Host r100\n\tPort 2222\n" + region,
			want:  "Include drafts/30-lab.conf\nHost r100\n\tPort 2222\n" + region,
		},
		{
			name:  "改行がCRLFならIncludeの行もCRLF",
			entry: "Host r100\r\n\tPort 2222\r\n",
			want:  "Include drafts/30-lab.conf\r\nHost r100\r\n\tPort 2222\r\n",
		},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			service, root := newIncludeAddService(t, testCase.entry)

			if _, err := service.Save(includeAddRequest(includeAddFile)); err != nil {
				t.Fatalf("Save = %v", err)
			}

			if got := readWorkspace(t, root, entryFileName); got != testCase.want {
				t.Errorf("config =\n%s\nwant\n%s", got, testCase.want)
			}
			if unincluded, err := service.UnincludedFiles(); err != nil || slices.Contains(unincluded, includeAddFile) {
				t.Errorf("UnincludedFiles = %v, %v, want no %s", unincluded, err, includeAddFile)
			}
		})
	}
}

func TestSSHのconfigが無くてもIncludeに追加するとconfigを作る(t *testing.T) {
	service, root := newIncludeAddService(t, "")
	if err := os.Remove(filepath.Join(root, entryFileName)); err != nil {
		t.Fatal(err)
	}

	if _, err := service.Save(includeAddRequest(includeAddFile)); err != nil {
		t.Fatalf("Save = %v", err)
	}

	if got, want := readWorkspace(t, root, entryFileName), "Include drafts/30-lab.conf\n"; got != want {
		t.Errorf("config = %q, want %q", got, want)
	}
}

func Test空白を含むパスをIncludeに追加すると引用符で囲む(t *testing.T) {
	service, root := newIncludeAddService(t, "Include conf.d/*.conf\nHost r100\n")
	writeUnder(t, root, map[string]string{"old lab/30 mirage.conf": "Host mirage\n"})

	if _, err := service.Save(includeAddRequest("old lab/30 mirage.conf")); err != nil {
		t.Fatalf("Save = %v", err)
	}

	want := "Include conf.d/*.conf\nInclude \"old lab/30 mirage.conf\"\nHost r100\n"
	if got := readWorkspace(t, root, entryFileName); got != want {
		t.Errorf("config = %q, want %q", got, want)
	}
	assertUnincludedFiles(t, service, includeAddFile)
}

func TestIncludeへの追加のプレビューは書き込まずにconfigの差分と変わる最終的な値を返す(t *testing.T) {
	const entry = "Host r100 dunlin\n\tHostName 192.0.2.1\n"
	service, root := newIncludeAddService(t, entry)

	preview, err := service.Preview(includeAddRequest(includeAddFile))
	if err != nil {
		t.Fatalf("Preview = %v", err)
	}

	if preview.Operation != "config.include_add" {
		t.Errorf("operation = %q", preview.Operation)
	}
	if len(preview.Diffs) != 1 || preview.Diffs[0].Path != entryFileName {
		t.Errorf("diffs = %#v, want only the entry file", preview.Diffs)
	}
	// 足したファイルは、~/.ssh/config の Host より先に読まれる。
	if got, want := previewAliasesWith(preview, "HostName"), []string{"dunlin"}; !slices.Equal(got, want) {
		t.Errorf("aliases whose HostName changes = %v, want %v", got, want)
	}
	if got := readWorkspace(t, root, entryFileName); got != entry {
		t.Errorf("the preview wrote %q", got)
	}
}

func TestIncludeへの追加は履歴にinclude_addとして残る(t *testing.T) {
	service, _ := newIncludeAddService(t, "Host r100\n")

	if _, err := service.Save(includeAddRequest(includeAddFile)); err != nil {
		t.Fatalf("Save = %v", err)
	}

	history, err := service.History()
	if err != nil {
		t.Fatal(err)
	}
	if len(history) != 1 || history[0].Operation != "config.include_add" {
		t.Errorf("history = %#v, want one config.include_add", history)
	}
}

func TestIncludeされていないファイルに無いパスのIncludeへの追加は断る(t *testing.T) {
	const entry = "Include conf.d/*.conf\n"
	service, root := newIncludeAddService(t, entry)
	writePrivateKey(t, filepath.Join(root, "deploy.conf"))

	for name, path := range map[string]string{
		"Include済みのファイル":  "conf.d/10-home.conf",
		"~/.ssh/config自身": entryFileName,
		"無いファイル":          "drafts/absent.conf",
		".confの名前で置いた鍵":   "deploy.conf",
	} {
		if _, err := service.Save(includeAddRequest(path)); !errors.Is(err, ErrUnincludedFileNotFound) {
			t.Errorf("%s: Save = %v, want ErrUnincludedFileNotFound", name, err)
		}
	}
	if got := readWorkspace(t, root, entryFileName); got != entry {
		t.Errorf("config = %q, want it unchanged", got)
	}
}

// 「*」や「%h」は、Include の引数ではその文字のままに読まれない。行を足しても、ファイルは読まれないままになる。
func TestIncludeで別の意味になる文字を含むパスのIncludeへの追加は断る(t *testing.T) {
	const entry = "Host r100\n"
	service, root := newIncludeAddService(t, entry)

	for _, path := range []string{"drafts/[old].conf", "drafts/50%.conf", "drafts/${LAB}.conf", "~lab.conf"} {
		writeUnder(t, root, map[string]string{path: "Host mirage\n"})
		if _, err := service.Save(includeAddRequest(path)); !errors.Is(err, ErrIncludePathNotLiteral) {
			t.Errorf("%s: Save = %v, want ErrIncludePathNotLiteral", path, err)
		}
	}
	if got := readWorkspace(t, root, entryFileName); got != entry {
		t.Errorf("config = %q, want it unchanged", got)
	}
}

// connections/ の中を読む Include が生成領域の外にあると、次のグループの保存が RegionIncludeExistsError で断られる。
func TestグループのファイルのIncludeへの追加は断る(t *testing.T) {
	const entry = "Host r100\n"
	service, root := newIncludeAddService(t, entry)

	for _, path := range []string{"connections/old/mirage.conf", "connections/pelican.conf"} {
		writeUnder(t, root, map[string]string{path: "Host mirage\n"})
		if _, err := service.Save(includeAddRequest(path)); !errors.Is(err, ErrIncludePathInConnections) {
			t.Errorf("%s: Save = %v, want ErrIncludePathInConnections", path, err)
		}
	}
	if got := readWorkspace(t, root, entryFileName); got != entry {
		t.Errorf("config = %q, want it unchanged", got)
	}
}

func Test引用符が閉じていないファイルのIncludeへの追加はその行を示してプレビューの前に断る(t *testing.T) {
	service, root := newIncludeAddService(t, "Host r100\n")
	writeUnder(t, root, map[string]string{includeAddFile: "Host dunlin\n\tHostName \"192.0.2.6\n"})

	_, err := service.Preview(includeAddRequest(includeAddFile))

	var syntaxError *SyntaxError
	if !errors.As(err, &syntaxError) {
		t.Fatalf("Preview = %v, want SyntaxError", err)
	}
	if syntaxError.Path != includeAddFile || syntaxError.Line != 2 {
		t.Errorf("syntax error at %s:%d, want %s:2", syntaxError.Path, syntaxError.Line, includeAddFile)
	}
}

// ファイルを保存するときと同じ基準にそろえる。OpenSSH が知らないディレクティブは、保存も断らず、設定の問題として知らせる。
func TestOpenSSHが知らないディレクティブのあるファイルは保存と同じくIncludeにも追加できる(t *testing.T) {
	const contents = "Host dunlin\n\tHostNmae 192.0.2.6\n"
	service, root := newIncludeAddService(t, "Host r100\n")
	base := readWorkspace(t, root, includeAddFile)
	if _, err := service.Save(EditRequest{Kind: EditFileRaw, Path: includeAddFile, Base: base, Raw: contents}); err != nil {
		t.Fatalf("saving the file itself = %v", err)
	}

	if _, err := service.Save(includeAddRequest(includeAddFile)); err != nil {
		t.Errorf("Save = %v", err)
	}
}

func Test生成領域のマーカーが片方しか無ければIncludeへの追加は断る(t *testing.T) {
	service, _ := newIncludeAddService(t, RegionStartMarker+"\nHost r100\n")

	if _, err := service.Save(includeAddRequest(includeAddFile)); !errors.Is(err, ErrRegionDamaged) {
		t.Errorf("Save = %v, want ErrRegionDamaged", err)
	}
}
