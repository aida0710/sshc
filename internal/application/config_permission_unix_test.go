//go:build unix

package application

import (
	"os"
	"path/filepath"
	"testing"
)

// configFile は、テストが書く設定のファイルである。
type configFile struct {
	path     string
	contents string
	mode     os.FileMode
}

// writeConfigWithMode は、file.path に file.contents を書き、umask に左右されないよう chmod で file.mode にする。
func writeConfigWithMode(t *testing.T, file configFile) {
	t.Helper()
	if err := os.WriteFile(file.path, []byte(file.contents), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(file.path, file.mode); err != nil {
		t.Fatal(err)
	}
}

// ほかのユーザーが書ける Include のファイルは、OpenSSH と同じく読まない。読めば、書ける人が
// ProxyCommand を足して、このユーザーとしてコマンドを実行できる。
func TestAnIncludedFileOtherUsersCanWriteIsNotUsedToConnect(t *testing.T) {
	service, workspace := newTestService(t)
	shared := filepath.Join(t.TempDir(), "team.conf")
	writeConfigWithMode(t, configFile{path: shared, contents: "Host mirage\n  HostName 192.0.2.10\n  ProxyCommand nc %h %p\n", mode: 0o666})
	writeConfigWithMode(t, configFile{path: filepath.Join(workspace.Root(), "config"), contents: "Include " + shared + "\n", mode: 0o600})

	resolved, err := service.ResolveConnection("mirage")
	if err != nil {
		t.Fatalf("ResolveConnection = %v", err)
	}
	if command := resolved.First("proxycommand"); command != "" {
		t.Fatalf("ProxyCommand %q came from a file other users can write", command)
	}
}

// グループが書ける ~/.ssh/config も読まない。OpenSSH は "Bad owner or permissions" で止まる。
func TestAUserConfigTheGroupCanWriteIsNotUsedToConnect(t *testing.T) {
	service, workspace := newTestService(t)
	writeConfigWithMode(t, configFile{
		path: filepath.Join(workspace.Root(), "config"), contents: "Host pelican\n  HostName 192.0.2.11\n  ProxyCommand nc %h %p\n", mode: 0o664,
	})

	resolved, err := service.ResolveConnection("pelican")
	if err != nil {
		t.Fatalf("ResolveConnection = %v", err)
	}
	if command := resolved.First("proxycommand"); command != "" {
		t.Fatalf("ProxyCommand %q came from a ~/.ssh/config the group can write", command)
	}
}

// 持ち主だけが書けるファイルは、ほかのユーザーが読めても（0644）これまでどおり使う。
func TestAUserConfigOnlyItsOwnerCanWriteIsUsedToConnect(t *testing.T) {
	service, workspace := newTestService(t)
	writeConfigWithMode(t, configFile{
		path: filepath.Join(workspace.Root(), "config"), contents: "Host dunlin\n  HostName 192.0.2.12\n  ProxyCommand nc %h %p\n", mode: 0o644,
	})

	resolved, err := service.ResolveConnection("dunlin")
	if err != nil {
		t.Fatalf("ResolveConnection = %v", err)
	}
	if command := resolved.First("proxycommand"); command != "nc %h %p" {
		t.Fatalf("ProxyCommand = %q, want the one in ~/.ssh/config", command)
	}
}
