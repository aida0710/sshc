package shellquote

import "testing"

// 引用したパスは、そのマシンのシェルへ貼り付けると、元のパスのまま1語になる。
func TestAPathIsQuotedForTheShellOfTheMachine(t *testing.T) {
	t.Parallel()
	for _, test := range []struct{ goos, path, want string }{
		{"linux", "/home/taro yamada/.ssh/id_yubikey", "'/home/taro yamada/.ssh/id_yubikey'"},
		{"darwin", "/Users/o'hara/.ssh/id_yubikey", `'/Users/o'"'"'hara/.ssh/id_yubikey'`},
		{"windows", `C:\Users\Taro Yamada\.ssh\id_yubikey`, `"C:\Users\Taro Yamada\.ssh\id_yubikey"`},
		{"windows", `C:\Users\$taro yamada\.ssh\id_yubikey`, `'C:\Users\$taro yamada\.ssh\id_yubikey'`},
	} {
		if got := Quote(test.goos, test.path); got != test.want {
			t.Errorf("%s: Quote(%q) = %q, want %q", test.goos, test.path, got, test.want)
		}
	}
}
