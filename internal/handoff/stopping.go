package handoff

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	"sshc/internal/storage"
)

// StoppingFileName は、止まる処理を始めたエンジンの PID を、処理が終わるまで置くファイルである。
//
// エンジンは止まり始めに handoff を消すが、engine.lock は最後まで持つ。handoff だけを見る CLI は、その間を「動いて
// いない」と取り違え、終わらせるプロセスも案内できない。
const StoppingFileName = FileName + ".stopping"

// stoppingTemporaryPrefix は、公開前の文書を同じディレクトリに隠す名前の先頭。
const stoppingTemporaryPrefix = "." + StoppingFileName + ".tmp-"

type stoppingDocument struct {
	PID int `json:"pid"`
}

// MarkStopping は、pid のエンジンが止まる処理を始めたことを書く。
func MarkStopping(directory string, pid int) error {
	body, err := json.Marshal(stoppingDocument{PID: pid})
	if err != nil {
		return err
	}
	return storage.WriteAtomicFile(
		storage.OSFileSystem{}, filepath.Join(directory, StoppingFileName), stoppingTemporaryPrefix, storage.FilePermission, body)
}

// StoppingPID は、止まる処理を始めたエンジンの PID を返す。書かれていないか読めなければ false。
//
// 処理の途中で強制終了したエンジンの分は、次のエンジンが起動するまで残る。まだ止まっていないかは、呼び出し側が
// engine.lock で確かめる。
func StoppingPID(directory string) (int, bool) {
	file, err := defaultHandoffFileOperations().open(filepath.Join(directory, StoppingFileName))
	if err != nil {
		return 0, false
	}
	defer func() { _ = file.Close() }()
	body, err := readHandoffBody(file)
	if err != nil {
		return 0, false
	}
	var document stoppingDocument
	if err := json.Unmarshal(body, &document); err != nil || document.PID <= 0 {
		return 0, false
	}
	return document.PID, true
}

// ClearStopping は、MarkStopping が書いたものを消す。無ければ何もしない。
func ClearStopping(directory string) error {
	operations := defaultHandoffFileOperations()
	path := filepath.Join(directory, StoppingFileName)
	file, err := operations.open(path)
	if err == nil {
		err = operations.remove(file, path)
	}
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}
