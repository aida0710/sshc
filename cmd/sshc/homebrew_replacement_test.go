package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"sshc/internal/selfupdate"
)

// homebrewKegs は、brew upgrade を実行したあとの Homebrew の置き場所である。running は sshc エンジンが動かしている
// 更新前の実行ファイル、installed は Homebrew が今入れている実行ファイルを指す formula の prefix。
type homebrewKegs struct {
	running   string
	installed string
}

func upgradedHomebrewFixture(t *testing.T) homebrewKegs {
	t.Helper()
	prefix := t.TempDir()
	kegs := homebrewKegs{
		running:   filepath.Join(prefix, "Cellar", "sshc", "1.0.0", "bin", "sshc"),
		installed: filepath.Join(prefix, "opt", "sshc"),
	}
	upgradedKeg := filepath.Join(prefix, "Cellar", "sshc", "1.1.0")
	for path, contents := range map[string]string{
		kegs.running: "sshc 1.0.0",
		filepath.Join(upgradedKeg, "bin", "sshc"): "sshc 1.1.0",
		filepath.Join(prefix, "bin", "brew"):      "#!/bin/sh\n",
	} {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(contents), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.MkdirAll(filepath.Dir(kegs.installed), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(upgradedKeg, kegs.installed); err != nil {
		t.Fatal(err)
	}
	return kegs
}

func TestWebUpdateInspectionAsksForARestartOnlyAfterHomebrewReplacedTheRunningSshc(t *testing.T) {
	if runtime.GOOS == "windows" || runtime.GOOS == "android" {
		t.Skip("Homebrew is not supported here")
	}
	removeRunningKeg := func(t *testing.T, kegs homebrewKegs) {
		t.Helper()
		if err := os.RemoveAll(filepath.Dir(filepath.Dir(kegs.running))); err != nil {
			t.Fatal(err)
		}
	}
	for _, scenario := range []struct {
		name string
		// prepare は、brew upgrade のあとの状態を変える。nil なら変えない。
		prepare func(*testing.T, homebrewKegs)
		// brewFails は、Homebrew が sshc を入れていないと答えるかである。
		brewFails bool
		reason    selfupdate.Failure
	}{
		{name: "the previous keg was cleaned up", prepare: removeRunningKeg, reason: "update_homebrew_restart_required"},
		{name: "the previous keg was kept", reason: "update_homebrew_restart_required"},
		{name: "Homebrew no longer installs sshc", prepare: removeRunningKeg, brewFails: true, reason: "update_unmanaged"},
		{name: "the installed keg has no sshc", prepare: func(t *testing.T, kegs homebrewKegs) {
			t.Helper()
			if err := os.Remove(filepath.Join(kegs.installed, "bin", "sshc")); err != nil {
				t.Fatal(err)
			}
		}, reason: "update_unmanaged"},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			kegs := upgradedHomebrewFixture(t)
			if scenario.prepare != nil {
				scenario.prepare(t, kegs)
			}
			dependencies := updateDependenciesRunning(fakeInstallationCommands{
				output: func(context.Context, string, ...string) ([]byte, error) {
					if scenario.brewFails {
						return nil, errors.New("no such keg")
					}
					return []byte(kegs.installed + "\n"), nil
				},
			})
			dependencies.executable = func() (string, error) { return kegs.running, nil }

			_, err := inspectWebInstallation(context.Background(), dependencies)
			if err != scenario.reason {
				t.Fatalf("inspection = %v, want %v", err, scenario.reason)
			}
		})
	}
}

func TestWebUpdateInspectionKeepsARemovedExecutableOutsideHomebrewUnmanaged(t *testing.T) {
	dependencies := updateDependenciesRunning(fakeInstallationCommands{
		output: func(context.Context, string, ...string) ([]byte, error) {
			t.Error("asked Homebrew about an executable it did not install")
			return nil, errors.New("unexpected command")
		},
	})
	dependencies.executable = func() (string, error) { return filepath.Join(t.TempDir(), "sshc"), nil }
	if _, err := inspectWebInstallation(context.Background(), dependencies); err != selfupdate.Failure("update_unmanaged") {
		t.Fatalf("inspection = %v", err)
	}
}
