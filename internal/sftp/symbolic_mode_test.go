package sftp

import (
	"io/fs"
	"testing"
)

func TestSymbolicModeReadsAsLsShowsIt(t *testing.T) {
	for _, test := range []struct {
		name string
		mode fs.FileMode
		want string
	}{
		{"ふつうのファイル", 0o640, "-rw-r-----"},
		{"フォルダ", fs.ModeDir | 0o755, "drwxr-xr-x"},
		{"setgidのフォルダ", fs.ModeDir | fs.ModeSetgid | 0o755, "drwxr-sr-x"},
		{"stickyのフォルダ", fs.ModeDir | fs.ModeSticky | 0o777, "drwxrwxrwt"},
		{"setuidの実行ファイル", fs.ModeSetuid | 0o755, "-rwsr-xr-x"},
		{"実行できないファイルのsetuid・setgid・sticky", fs.ModeSetuid | fs.ModeSetgid | fs.ModeSticky | 0o644, "-rwSr-Sr-T"},
		{"シンボリックリンク", fs.ModeSymlink | 0o777, "lrwxrwxrwx"},
		{"キャラクターデバイス", fs.ModeDevice | fs.ModeCharDevice | 0o666, "crw-rw-rw-"},
		{"ブロックデバイス", fs.ModeDevice | 0o660, "brw-rw----"},
		{"名前付きパイプ", fs.ModeNamedPipe | 0o600, "prw-------"},
		{"ソケット", fs.ModeSocket | 0o755, "srwxr-xr-x"},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := SymbolicMode(test.mode); got != test.want {
				t.Fatalf("SymbolicMode(%v) = %q, want %q", test.mode, got, test.want)
			}
		})
	}
}
