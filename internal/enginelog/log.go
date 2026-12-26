// Package enginelog owns the private, device-local background engine log.
package enginelog

import (
	"fmt"
	"os"
	"path/filepath"
	"time"

	"sshc/internal/filelock"
	"sshc/internal/privatefile"
	"sshc/internal/storage"
)

const DirectoryName = "logs"
const FileName = "engine.log"

// rotatedSuffix は、前のログの名前の末尾である。Open は、切り替えのたびに前のログを置き換える。
const rotatedSuffix = ".1"

// MaximumSize keeps the previous startup's diagnostics without unbounded growth across restarts.
const MaximumSize = 5 << 20

// rotationTimeout bounds contention between simultaneous, short log preparations.
const rotationTimeout = 5 * time.Second

func Path(stateDir string) string { return filepath.Join(stateDir, DirectoryName, FileName) }

// Open serializes rotation and writes a startup marker before the engine writes to the file.
func Open(stateDir, version string) (*os.File, error) {
	path := Path(stateDir)
	release, err := filelock.AcquireWithin(path+".lock", rotationTimeout)
	if err != nil {
		return nil, err
	}
	defer release()
	file, err := privatefile.OpenAppend(path)
	if err != nil {
		return nil, err
	}
	info, err := file.Stat()
	if err != nil {
		file.Close()
		return nil, err
	}
	if info.Size() > MaximumSize {
		if err := file.Close(); err != nil {
			return nil, err
		}
		if err := (storage.OSFileSystem{}).Rename(path, path+rotatedSuffix); err != nil {
			return nil, err
		}
		file, err = privatefile.OpenAppend(path)
		if err != nil {
			return nil, err
		}
	}
	if _, err := fmt.Fprintf(file, "=== sshc %s engine started in the background at %s ===\n", version, time.Now().Format(time.RFC3339)); err != nil {
		file.Close()
		return nil, err
	}
	return file, nil
}
