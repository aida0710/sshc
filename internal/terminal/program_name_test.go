package terminal

import "testing"

func TestScriptsAreNamedAfterTheScriptRatherThanTheInterpreter(t *testing.T) {
	for _, example := range []struct {
		command   string
		arguments []string
		want      string
	}{
		{"python3", []string{"/usr/bin/python3", "/home/aida/.local/bin/yt-dlp", "-x", "https://example.com/v"}, "yt-dlp"},
		{"python3", []string{"python3", "-u", "train.py", "--epochs", "3"}, "train"},
		{"python3.12", []string{"python3.12", "-W", "ignore", "manage.py", "runserver"}, "manage"},
		{"python3", []string{"python3", "-m", "http.server", "8000"}, "http.server"},
		{"python", []string{"python", "-mpip", "install", "rich"}, "pip"},
		{"node", []string{"node", "/home/aida/.npm-global/bin/gemini"}, "gemini"},
		{"node", []string{"node", "--require", "./hook.js", "server.mjs"}, "server"},
		{"node", []string{"node", "/usr/lib/node_modules/@google/gemini-cli/dist/index.js"}, "gemini-cli"},
		{"node", []string{"node", "/srv/tool/dist/cli.js"}, "tool"},
		{"bun", []string{"bun", "run", "./scripts/seed.ts"}, "seed"},
		{"deno", []string{"deno", "run", "--allow-net", "serve.ts"}, "serve"},
		{"ruby", []string{"ruby", "bin/rails", "server"}, "rails"},
		{"php", []string{"php", "artisan", "serve"}, "artisan"},
	} {
		if got := ProgramName(example.command, example.arguments); got != example.want {
			t.Errorf("ProgramName(%q, %q) = %q, want %q", example.command, example.arguments, got, example.want)
		}
	}
}

func TestInterpreterKeepsItsNameWhenItRunsNoScript(t *testing.T) {
	for _, example := range []struct {
		command   string
		arguments []string
	}{
		{"python3", []string{"python3"}},
		{"python3", []string{"python3", "-c", "print(1)"}},
		{"node", []string{"node", "-e", "console.log(1)"}},
		{"bun", []string{"bun", "install"}},
		{"bun", []string{"bun", "run", "dev"}},
		{"deno", []string{"deno", "fmt"}},
		{"perl", []string{"perl", "-e", "print 1"}},
		{"python3", nil},
	} {
		if got := ProgramName(example.command, example.arguments); got != example.command {
			t.Errorf("ProgramName(%q, %q) = %q, want the interpreter", example.command, example.arguments, got)
		}
	}
}

func TestNameTheKernelCutShortIsTakenFromHowTheProgramWasStarted(t *testing.T) {
	if got := ProgramName("kube-controller", []string{"/usr/local/bin/kube-controller-manager", "--v=2"}); got != "kube-controller-manager" {
		t.Fatalf("cut name = %q", got)
	}
	if got := ProgramName("bash", []string{"-bash"}); got != "bash" {
		t.Fatalf("login shell = %q, want the name without the login mark", got)
	}
	if got := ProgramName("sshd-session", []string{"sshd: aida@pts/0"}); got != "sshd-session" {
		t.Fatalf("program that rewrote its arguments = %q", got)
	}
}

func TestCommandLineIsSplitAtItsNullCharacters(t *testing.T) {
	got := SplitCommandLine([]byte("python3\x00-m\x00http.server\x00"))
	if len(got) != 3 || got[0] != "python3" || got[2] != "http.server" {
		t.Fatalf("SplitCommandLine = %q", got)
	}
	if got := SplitCommandLine(nil); got != nil {
		t.Fatalf("SplitCommandLine(nil) = %q", got)
	}
}

func TestFoldersUnderTheHomeFolderStartWithATilde(t *testing.T) {
	for _, example := range []struct{ directory, home, want string }{
		{"/home/aida", "/home/aida", "~"},
		{"/home/aida/src/sshc", "/home/aida", "~/src/sshc"},
		{"/home/aida/src", "/home/aida/", "~/src"},
		{"/home/aida2/src", "/home/aida", "/home/aida2/src"},
		{"/srv/logs", "/home/aida", "/srv/logs"},
		{"/srv/logs", "", "/srv/logs"},
		{"/srv/logs", "/", "/srv/logs"},
		// Windows のパスは、OSC 7 から読んだ形（C:/Users、/C:/Users）でも、OS の書き方（C:\Users）でも、大文字と
		// 小文字を区別せずに比べる。区切りは / にそろえて出す。
		{"C:/Users/r100/src/api", "C:/Users/r100", "~/src/api"},
		{"/C:/Users/r100/src/api", "C:/Users/r100", "~/src/api"},
		{`C:\Users\r100\src\api`, "C:/Users/r100", "~/src/api"},
		{"c:/users/R100/src", `C:\Users\r100`, "~/src"},
		{"C:/Users/r100", "C:/Users/r100", "~"},
		{"C:/Users/r1000/src", "C:/Users/r100", "C:/Users/r1000/src"},
		{"D:/Users/r100/src", "C:/Users/r100", "D:/Users/r100/src"},
	} {
		if got := HomeRelativeDirectory(example.directory, example.home); got != example.want {
			t.Errorf("HomeRelativeDirectory(%q, %q) = %q, want %q", example.directory, example.home, got, example.want)
		}
	}
}
