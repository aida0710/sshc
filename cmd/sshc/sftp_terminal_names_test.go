package main

import (
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"testing"
	"unicode"
)

// serverChosenName は、SFTP サーバーが決められるファイル名の例。ESC で始まる列（OSC と CSI）と、
// 1文字で CSI になる C1 の制御文字を含む。ターミナルがそのまま受け取ると、画面やクリップボードを書き換える。
const serverChosenName = "report\x1b]52;c;cmVwb3J0\x07\x1b[1A\u009b2K.txt"

// terminalControlCharacters は、output のうち、改行のほかの制御文字を返す。
func terminalControlCharacters(output string) []rune {
	var found []rune
	for _, character := range output {
		if character != '\n' && unicode.IsControl(character) {
			found = append(found, character)
		}
	}
	return found
}

// refusingEngine は、転送の登録を断る偽の sshc エンジンを返す。転送の行を書いたあと、何も保存せずに
// 失敗させるのに使う。
func refusingEngine(t *testing.T) *engineAPI {
	t.Helper()
	server := engineTestServer(http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
		response.WriteHeader(http.StatusInternalServerError)
	}))
	t.Cleanup(server.Close)
	return testSFTPEngine(server)
}

func TestSFTPGetWritesServerChosenNamesToTheTerminalWithoutControlCharacters(t *testing.T) {
	plan := sftpCLIPlan{
		Action: "get", Alias: "mirage",
		Files: []sftpCLIFile{{
			Source: "/srv/" + serverChosenName, Destination: filepath.Join(t.TempDir(), serverChosenName), Size: 1,
		}},
		SkippedPaths: []sftpCLISkip{{Path: "/srv/link-" + serverChosenName, Reason: "the link target cannot be read"}},
	}
	var stderr strings.Builder
	_ = executeSFTPGet(t.Context(), refusingEngine(t), plan, sftpInvocation{Alias: "mirage", Jobs: 1}, &stderr)
	if found := terminalControlCharacters(stderr.String()); len(found) != 0 {
		t.Fatalf("stderr carries control characters %q: %q", found, stderr.String())
	}
	if !strings.Contains(stderr.String(), "get  mirage:/srv/report") || !strings.Contains(stderr.String(), "skip /srv/link-report") {
		t.Fatalf("stderr does not name the files: %q", stderr.String())
	}
}

func TestSFTPPutWritesNamesToTheTerminalWithoutControlCharacters(t *testing.T) {
	plan := sftpCLIPlan{
		Action: "put", Alias: "mirage",
		Files: []sftpCLIFile{{
			Source: filepath.Join(t.TempDir(), serverChosenName), Destination: "/srv/" + serverChosenName, Size: 1,
		}},
	}
	var stderr strings.Builder
	_ = executeSFTPPut(t.Context(), refusingEngine(t), plan, sftpInvocation{Alias: "mirage", Jobs: 1}, &stderr)
	if found := terminalControlCharacters(stderr.String()); len(found) != 0 {
		t.Fatalf("stderr carries control characters %q: %q", found, stderr.String())
	}
	if !strings.Contains(stderr.String(), "-> mirage:/srv/report") {
		t.Fatalf("stderr does not name the file: %q", stderr.String())
	}
}

func TestSFTPProgressShowsServerChosenNamesWithoutControlCharacters(t *testing.T) {
	display := &sftpCLIProgressDisplay{output: new(strings.Builder), state: sftpCLIProgressState{files: 1}}
	display.track("get_12345678", serverChosenName)
	display.mutex.Lock()
	lines := display.state.lines()
	display.mutex.Unlock()
	for _, line := range lines {
		if found := terminalControlCharacters(line); len(found) != 0 {
			t.Fatalf("progress line carries control characters %q: %q", found, line)
		}
	}
	if len(lines) != 1 || !strings.HasPrefix(lines[0], "preparing  report") {
		t.Fatalf("progress lines = %q", lines)
	}
}

func TestSFTPFailureNamesTheServerChosenPathWithoutControlCharacters(t *testing.T) {
	for _, cause := range []error{
		fmt.Errorf("%w: /srv/%s", errSFTPUnsupportedLocal, serverChosenName),
		fmt.Errorf("%w: /srv/%s", errSFTPRemoteDirectoryMissing, serverChosenName),
	} {
		var stdout, stderr strings.Builder
		finishSFTPFailure(false, cause, &stdout, &stderr)
		if found := terminalControlCharacters(stderr.String()); len(found) != 0 {
			t.Errorf("stderr carries control characters %q: %q", found, stderr.String())
		}
		if !strings.Contains(stderr.String(), "/srv/report") {
			t.Errorf("stderr does not name the path: %q", stderr.String())
		}
	}
}
