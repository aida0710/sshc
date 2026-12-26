package shellhandover

import (
	"bufio"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"

	"golang.org/x/sys/unix"

	"sshc/internal/terminal"
)

// FormatVersion は、エンジンどうしで渡す状態（terminal.KeptShell）の形式の番号である。更新では、違うバージョンのエンジンが
// 読む。欄を足すだけなら変えない。欄の意味を変えたら上げる。番号が違う状態は読まず、シェルだけを引き継ぐ。
const FormatVersion = 1

// 状態の memfd は、先頭に中身の長さを置き、そのあとに JSON を並べる。1つめが stateHeader、続きが KeptShell を1つずつ
// である。長さは最後に書くので、書いている途中で強制終了したエンジンの状態は、長さ 0（中身なし）に見える。
const stateLengthBytes = 8

type stateHeader struct {
	Version int
	Shells  int
}

var errNoState = errors.New("the state is empty or was being written")

// newStateFile は、メモリの中だけにあるファイルを作る。最後の fd が閉じると、中身ごと無くなる。
func newStateFile() (*os.File, error) {
	fd, err := unix.MemfdCreate("sshc-shells", unix.MFD_CLOEXEC)
	if err != nil {
		return nil, fmt.Errorf("create the memory file: %w", err)
	}
	return os.NewFile(uintptr(fd), stateName), nil
}

func writeState(file *os.File, shells []terminal.KeptShell) error {
	if err := writeStateLength(file, 0); err != nil {
		return err
	}
	// 前の中身が大きかったときのメモリも返す。
	if err := file.Truncate(stateLengthBytes); err != nil {
		return err
	}
	contents := io.NewOffsetWriter(file, stateLengthBytes)
	buffered := bufio.NewWriter(contents)
	encoder := json.NewEncoder(buffered)
	if err := encoder.Encode(stateHeader{Version: FormatVersion, Shells: len(shells)}); err != nil {
		return err
	}
	for _, shell := range shells {
		if err := encoder.Encode(shell); err != nil {
			return err
		}
	}
	if err := buffered.Flush(); err != nil {
		return err
	}
	length, err := contents.Seek(0, io.SeekCurrent)
	if err != nil {
		return err
	}
	return writeStateLength(file, uint64(length))
}

func writeStateLength(file *os.File, length uint64) error {
	_, err := file.WriteAt(binary.BigEndian.AppendUint64(nil, length), 0)
	return err
}

func readState(file *os.File) ([]terminal.KeptShell, error) {
	var length [stateLengthBytes]byte
	if _, err := file.ReadAt(length[:], 0); err != nil {
		return nil, errNoState
	}
	size := binary.BigEndian.Uint64(length[:])
	if size == 0 {
		return nil, errNoState
	}
	decoder := json.NewDecoder(bufio.NewReader(io.NewSectionReader(file, stateLengthBytes, int64(size))))
	var header stateHeader
	if err := decoder.Decode(&header); err != nil {
		return nil, err
	}
	if header.Version != FormatVersion {
		return nil, fmt.Errorf("the state is in format %d, not %d", header.Version, FormatVersion)
	}
	shells := make([]terminal.KeptShell, 0, header.Shells)
	for range header.Shells {
		var shell terminal.KeptShell
		if err := decoder.Decode(&shell); err != nil {
			return shells, err
		}
		shells = append(shells, shell)
	}
	return shells, nil
}
