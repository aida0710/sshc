package sftp_test

import (
	"io"
	"io/fs"
	"testing"

	"sshc/internal/sftp"
)

// writtenModeRemote は、中身を書いたときに、そのファイルがどの権限だったかを覚える。
type writtenModeRemote struct {
	*fakeRemote
	writtenModes []fs.FileMode
}

func (remote *writtenModeRemote) recordModeOf(name string) func() {
	return func() {
		remote.writtenModes = append(remote.writtenModes, remote.nodes[name].mode.Perm())
	}
}

func (remote *writtenModeRemote) Create(name string) (io.WriteCloser, error) {
	created, err := remote.fakeRemote.Create(name)
	if err != nil {
		return nil, err
	}
	return modeRecordingWriter{WriteCloser: created, recordMode: remote.recordModeOf(name)}, nil
}

func (remote *writtenModeRemote) OpenFile(name string, flags int) (sftp.WriteSeekCloser, error) {
	opened, err := remote.fakeRemote.OpenFile(name, flags)
	if err != nil {
		return nil, err
	}
	return modeRecordingSeekWriter{WriteSeekCloser: opened, recordMode: remote.recordModeOf(name)}, nil
}

type modeRecordingWriter struct {
	io.WriteCloser
	recordMode func()
}

func (writer modeRecordingWriter) Write(contents []byte) (int, error) {
	writer.recordMode()
	return writer.WriteCloser.Write(contents)
}

type modeRecordingSeekWriter struct {
	sftp.WriteSeekCloser
	recordMode func()
}

func (writer modeRecordingSeekWriter) Write(contents []byte) (int, error) {
	writer.recordMode()
	return writer.WriteSeekCloser.Write(contents)
}

// uploadOver は、ジョブを使わずに、target を contents で上書きするアップロードを終わりまで行う。
func uploadOver(t *testing.T, remote sftp.Remote, target, contents string) {
	t.Helper()
	service := metadataService(remote)
	manager := newTestTransferManager(t, &service)
	size := int64(len(contents))
	upload := sftp.UploadTarget{Alias: "edge", ID: "transfer_overwrite", RemotePath: target}
	started, err := manager.StartUploadPartForTest(t.Context(), upload.Alias, upload.ID, target, sftp.StartUploadOptions{Size: size, Overwrite: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := manager.AppendUploadPartForTest(t.Context(), sftp.UploadAppend{Target: upload, Total: size, Contents: []byte(contents)}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.CompleteUploadPartForTest(t.Context(), sftp.UploadCompletion{
		Target: upload, Total: size, ExpectedRevision: started.ExpectedRevision, SourceFingerprint: transferFingerprint(t, []byte(contents)),
	}); err != nil {
		t.Fatal(err)
	}
}

func TestReplacingAPrivateServerFileHidesTheContentsWhileTheyAreWritten(t *testing.T) {
	const target = "/srv/settings.env"
	replacements := map[string]func(*testing.T, *writtenModeRemote){
		"save": func(t *testing.T, remote *writtenModeRemote) {
			service := metadataService(remote)
			opened, err := service.ReadText(t.Context(), "edge", target)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := service.SaveText(t.Context(), "edge", target, "new", opened.Revision); err != nil {
				t.Fatal(err)
			}
		},
		"upload": func(t *testing.T, remote *writtenModeRemote) { uploadOver(t, remote, target, "new") },
		"put": func(t *testing.T, remote *writtenModeRemote) {
			request := sftp.RemoteTransferRequest{
				SourcePath: localSource(t, "new"), TargetAlias: "edge", TargetPath: target, Operation: sftp.RemotePut, Overwrite: true,
			}
			if err := metadataService(remote).CopyLocal(t.Context(), request, nil); err != nil {
				t.Fatal(err)
			}
		},
		"resumable put": func(t *testing.T, remote *writtenModeRemote) {
			service := metadataService(remote)
			manager := newTestTransferManager(t, &service)
			createFileRecoveryJob(t, manager, sftp.CreateTransferJob{
				Alias: "edge", SourceAlias: "edge", SourcePath: localSource(t, "new"), RemotePath: target,
				Operation: sftp.RemotePut, TotalBytes: 3, Overwrite: true,
			})
			awaitRecoveryStatus(t, manager, sftp.TransferCompleted)
		},
		"copy": func(t *testing.T, remote *writtenModeRemote) {
			source := remoteWith(map[string]node{"/settings.env": file("settings.env", "new", 0o600)})
			request := sftp.RemoteTransferRequest{
				SourceAlias: "source", SourcePath: "/settings.env", TargetAlias: "target", TargetPath: target, Operation: sftp.RemoteCopy, Overwrite: true,
			}
			if err := twoHostService(fakeConnection{source}, remote).CopyRemote(t.Context(), request, nil); err != nil {
				t.Fatal(err)
			}
		},
		"resumable copy": func(t *testing.T, remote *writtenModeRemote) {
			source := remoteWith(map[string]node{"/settings.env": file("settings.env", "new", 0o600)})
			service := twoHostService(fakeConnection{source}, remote)
			manager := newTestTransferManager(t, &service)
			createFileRecoveryJob(t, manager, sftp.CreateTransferJob{
				Alias: "target", SourceAlias: "source", SourcePath: "/settings.env", RemotePath: target,
				Operation: sftp.RemoteCopy, TotalBytes: 3, Overwrite: true,
			})
			awaitRecoveryStatus(t, manager, sftp.TransferCompleted)
		},
	}
	for name, replace := range replacements {
		t.Run(name, func(t *testing.T) {
			remote := &writtenModeRemote{fakeRemote: remoteWith(map[string]node{
				"/srv": directory("srv"), target: file("settings.env", "old", 0o600),
			})}
			replace(t, remote)
			if len(remote.writtenModes) == 0 {
				t.Fatal("no contents were written")
			}
			for _, mode := range remote.writtenModes {
				if mode != 0o600 {
					t.Fatalf("contents were written to a file with mode %o, want 600", mode)
				}
			}
			if replaced := remote.nodes[target]; string(replaced.content) != "new" || replaced.mode.Perm() != 0o600 {
				t.Fatalf("replaced file = %q with mode %o, want 600", replaced.content, replaced.mode.Perm())
			}
		})
	}
}

func TestStartingASplitUploadOverAPrivateFileHidesItsPart(t *testing.T) {
	remote := remoteWith(map[string]node{"/large.bin": file("large.bin", "old", 0o600)})
	service := serviceFor(remote)
	manager := newTestTransferManager(t, &service)
	job := sftp.CreateTransferJob{
		ID: "transfer_splitpart", BatchID: "batch_splitpart1", Alias: "edge", Direction: sftp.TransferUpload,
		Kind: sftp.TransferFile, Name: "large.bin", RemotePath: "/large.bin", TotalBytes: sftp.MinLargeFileThreshold, Overwrite: true,
		LargeFileThresholdBytes: sftp.MinLargeFileThreshold, LargeFileParallelism: 2, LargeFileChunkBytes: sftp.MinLargeFileChunkBytes,
	}
	if _, err := manager.CreateJob(job); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(job.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	started, err := manager.StartOwned(t.Context(), job.Alias, job.ID, job.RemotePath, sftp.StartUploadOptions{Size: job.TotalBytes})
	if err != nil {
		t.Fatal(err)
	}
	if started.Parallelism != 2 {
		t.Fatalf("upload was not split: %+v", started)
	}
	part := remote.nodes["/.large.bin.sshc-upload-"+job.ID+".part"]
	if part.mode.Perm() != 0o600 {
		t.Fatalf("part has mode %o, want 600", part.mode.Perm())
	}
}

func TestPuttingANewFileLeavesItsPermissionsToTheServer(t *testing.T) {
	source := localSource(t, "new")
	remote := remoteWith(map[string]node{"/srv": directory("srv")})
	request := sftp.RemoteTransferRequest{
		SourcePath: source, TargetAlias: "edge", TargetPath: "/srv/settings.env", Operation: sftp.RemotePut, Overwrite: true,
	}
	if err := serviceFor(remote).CopyLocal(t.Context(), request, nil); err != nil {
		t.Fatal(err)
	}
	// 代わりのサーバーは、ファイルを 0666 で作る。
	if created := remote.nodes["/srv/settings.env"]; created.mode.Perm() != 0o666 {
		t.Fatalf("new file has mode %o, want the server default", created.mode.Perm())
	}
}
