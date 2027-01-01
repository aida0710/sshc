package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// reportedSFTPFailure は、err を --json と人向けの両方で報告させ、種別と、標準エラー出力の文を返す。
func reportedSFTPFailure(t *testing.T, err error) (commandFailure, string) {
	t.Helper()
	var stdout, stderr strings.Builder
	finishSFTPFailure(true, err, &stdout, &stderr)
	var envelope commandEnvelope
	if err := json.Unmarshal([]byte(stdout.String()), &envelope); err != nil {
		t.Fatal(err)
	}
	if envelope.Failure == nil {
		t.Fatalf("envelope = %+v, want a failure", envelope)
	}
	finishSFTPFailure(false, err, &stdout, &stderr)
	return *envelope.Failure, stderr.String()
}

func TestALocalFileThatCannotBeUsedIsNotReportedAsAnEngineProblem(t *testing.T) {
	directory := t.TempDir()
	file := filepath.Join(directory, "notes.txt")
	if err := os.WriteFile(file, []byte("notes"), 0o600); err != nil {
		t.Fatal(err)
	}
	saved := filepath.Join(directory, "saved.bin")
	temporary, err := openTestSaveRoot(t, saved).createTemporary(saved)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(temporary.discard)
	// 閉じたファイルへの書き込みは、空きの無いディスクへの書き込みと同じく、os のエラーになる。
	if err := temporary.file.Close(); err != nil {
		t.Fatal(err)
	}
	_, writeErr := temporary.Write([]byte("contents"))
	_, folderErr := openSFTPSaveRoot(filepath.Join(file, "deep", "a.txt"))
	_, readErr := sftpFingerprint(t.Context(), temporary.file, 1)

	for name, test := range map[string]struct {
		err  error
		path string
	}{
		"writing the contents":              {writeErr, saved},
		"creating the destination's folder": {folderErr, filepath.Join(file, "deep")},
		"reading the source":                {readErr, temporary.file.Name()},
	} {
		t.Run(name, func(t *testing.T) {
			failure, message := reportedSFTPFailure(t, test.err)
			if failure != (commandFailure{Kind: "local_file_failed", Retryable: false}) {
				t.Fatalf("failure = %+v", failure)
			}
			if !strings.Contains(message, test.path+": ") {
				t.Fatalf("stderr = %q, want it to name %s and the reason", message, test.path)
			}
		})
	}
}

func TestATransferFailureSaysWhatHappenedAndWhere(t *testing.T) {
	for name, test := range map[string]struct {
		err     error
		want    commandFailure
		message string
	}{
		"the remote file grew": {errSFTPRemoteChanged, commandFailure{Kind: "remote_file_changed", Retryable: true}, "the remote file changed size"},
		"the relay was cut":    {errSFTPRelayCutShort, commandFailure{Kind: "download_incomplete", Retryable: true}, "did not arrive intact"},
		"the contents differ":  {errSFTPRevisionMismatch, commandFailure{Kind: "download_incomplete", Retryable: true}, "did not arrive intact"},
		"the local file grew":  {errLocalSourceChanged, commandFailure{Kind: "local_file_changed", Retryable: true}, "the local file changed"},
		"a name this machine cannot use": {
			fmt.Errorf("%w: %q", errSFTPLocalName, "a:b"), commandFailure{Kind: "unsupported_local_name", Retryable: false}, `"a:b"`,
		},
		"the server refused": {
			engineProblem{Status: http.StatusForbidden, Code: "sftp_permission_denied"},
			commandFailure{Kind: "sftp_permission_denied", Retryable: false}, "sftp_permission_denied",
		},
	} {
		t.Run(name, func(t *testing.T) {
			failure, message := reportedSFTPFailure(t, stoppedAtRemote("r100", "/srv/app.log", test.err))
			if failure != test.want {
				t.Fatalf("failure = %+v, want %+v", failure, test.want)
			}
			if !strings.Contains(message, test.message) || !strings.Contains(message, "the transfer stopped at r100:/srv/app.log\n") {
				t.Fatalf("stderr = %q", message)
			}
		})
	}
}

func TestACanceledTransferIsReportedAsCanceledWithoutAFile(t *testing.T) {
	var stdout, stderr strings.Builder
	err := stoppedAtRemote("r100", "/srv/app.log", fmt.Errorf("receive: %w", context.Canceled))
	if code := finishSFTPFailure(false, err, &stdout, &stderr); code != exitInterrupted {
		t.Fatalf("code = %d, want %d", code, exitInterrupted)
	}
	if stderr.String() != "sshc: sftp transfer was canceled\n" {
		t.Fatalf("stderr = %q", stderr.String())
	}
}

func TestPutNamesTheFileTheServerRefused(t *testing.T) {
	source := t.TempDir()
	refused := filepath.Join(source, "refused.txt")
	if err := os.WriteFile(refused, []byte("contents"), 0o600); err != nil {
		t.Fatal(err)
	}
	server := engineTestServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if strings.Contains(request.URL.Path, "/uploads/") {
			writeTestJSON(response, http.StatusForbidden, map[string]string{"code": "sftp_permission_denied", "message": "denied"})
			return
		}
		writeTestJSON(response, http.StatusOK, map[string]any{})
	}))
	t.Cleanup(server.Close)
	var progress strings.Builder
	err := executeSFTPPut(t.Context(), testSFTPEngine(server), sftpCLIPlan{
		Action: "put", Alias: "r100", Source: refused,
		Files: []sftpCLIFile{{Source: refused, Destination: "/srv/refused.txt", Size: int64(len("contents"))}},
	}, sftpInvocation{Action: sftpPut, Alias: "r100", Jobs: 1}, &progress)
	if !sftpIsPermissionDenied(err) {
		t.Fatalf("executeSFTPPut() = %v, want sftp_permission_denied", err)
	}
	var stopped sftpFailedFile
	if !errors.As(err, &stopped) || stopped.file != refused {
		t.Fatalf("executeSFTPPut() = %v, want it to name %s", err, refused)
	}
}
