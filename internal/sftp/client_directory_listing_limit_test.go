package sftp

import (
	"encoding/binary"
	"errors"
	"io"
	"net"
	"os"
	"strconv"
	"strings"
	"testing"

	pkgsftp "github.com/pkg/sftp"
)

// endlessLister は、一覧を終わらせない SFTP サーバーとして、毎回新しい名前を返し続ける。
type endlessLister struct{ listed *int }

func (lister endlessLister) ListAt(destination []os.FileInfo, _ int64) (int, error) {
	for index := range destination {
		*lister.listed++
		destination[index] = fixtureInfo{name: "entry-" + strconv.Itoa(*lister.listed)}
	}
	return len(destination), nil
}

func (lister endlessLister) Filelist(*pkgsftp.Request) (pkgsftp.ListerAt, error) {
	return lister, nil
}

// fixedLister は、決まった数の名前を返して一覧を終える。
type fixedLister int

func (count fixedLister) ListAt(destination []os.FileInfo, offset int64) (int, error) {
	written := 0
	for ; written < len(destination) && offset+int64(written) < int64(count); written++ {
		destination[written] = fixtureInfo{name: "entry-" + strconv.FormatInt(offset+int64(written), 10)}
	}
	if offset+int64(written) >= int64(count) {
		return written, io.EOF
	}
	return written, nil
}

func (count fixedLister) Filelist(*pkgsftp.Request) (pkgsftp.ListerAt, error) {
	return count, nil
}

func directoryLimitClient(t *testing.T, lister pkgsftp.FileLister) *Client {
	t.Helper()
	serverConnection, clientConnection := net.Pipe()
	server := pkgsftp.NewRequestServer(serverConnection, pkgsftp.Handlers{FileList: lister})
	done := make(chan struct{})
	go func() { defer close(done); _ = server.Serve(); _ = server.Close() }()
	client, err := newClientPipe(clientConnection, clientConnection)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = client.Close(); <-done })
	return client
}

func TestReadDirStopsAtTheEntryLimitWhenTheServerNeverEndsTheListing(t *testing.T) {
	listed := 0
	client := directoryLimitClient(t, endlessLister{listed: &listed})
	infos, err := client.ReadDir(t.Context(), "/endless")
	if !errors.Is(err, ErrTraversalLimit) {
		t.Fatalf("ReadDir() = %d entries, %v; want %v", len(infos), err, ErrTraversalLimit)
	}
	if listed > 2*maxDirectoryEntries {
		t.Fatalf("server listed %d entries before the limit stopped the listing", listed)
	}
}

func TestReadDirListsAFolderUpToTheEntryLimitAndCanListItAgain(t *testing.T) {
	client := directoryLimitClient(t, fixedLister(maxDirectoryEntries))
	for range 2 {
		infos, err := client.ReadDir(t.Context(), "/large")
		if err != nil {
			t.Fatal(err)
		}
		if len(infos) != maxDirectoryEntries {
			t.Fatalf("ReadDir() = %d entries, want %d", len(infos), maxDirectoryEntries)
		}
	}
}

// longNameLister は、件数の上限に届く前にメモリを使い果たそうとする SFTP サーバーとして、
// 1つの応答に長い名前を1項目ずつ入れて返し続ける。
type longNameLister struct {
	nameBytes int
	listed    *int
}

func (lister longNameLister) ListAt(destination []os.FileInfo, _ int64) (int, error) {
	*lister.listed++
	suffix := "-" + strconv.Itoa(*lister.listed)
	destination[0] = fixtureInfo{name: strings.Repeat("n", lister.nameBytes-len(suffix)) + suffix}
	return 1, nil
}

func (lister longNameLister) Filelist(*pkgsftp.Request) (pkgsftp.ListerAt, error) {
	return lister, nil
}

func TestReadDirStopsAtTheByteLimitWhenTheServerSendsLongNames(t *testing.T) {
	// pkg/sftp の1つの応答（256 KiB）に、名前と、名前を含む longname が収まる長さ。
	const nameBytes = 100 << 10
	listed := 0
	client := directoryLimitClient(t, longNameLister{nameBytes: nameBytes, listed: &listed})
	infos, err := client.ReadDir(t.Context(), "/long")
	if !errors.Is(err, ErrTraversalLimit) {
		t.Fatalf("ReadDir() = %d entries, %v; want %v", len(infos), err, ErrTraversalLimit)
	}
	// 名前だけで上限に届く項目数に、送り手が先に出した分の余裕を足した数で止まる。
	if limit := maxDirectoryListingBytes/nameBytes + 8; listed > limit {
		t.Fatalf("server listed %d long names before the byte limit stopped the listing, want at most %d", listed, limit)
	}
}

// sftpString は、SFTP の長さ付きの文字列の欄である。
func sftpString(value string) []byte {
	return append(binary.BigEndian.AppendUint32(nil, uint32(len(value))), value...)
}

// requestFrame は、pkg/sftp が送る形（長さの欄、種類、要求ID、本文）の要求である。
func requestFrame(packetType byte, requestID uint32, body ...[]byte) []byte {
	payload := binary.BigEndian.AppendUint32([]byte{packetType}, requestID)
	for _, part := range body {
		payload = append(payload, part...)
	}
	return append(binary.BigEndian.AppendUint32(nil, uint32(len(payload))), payload...)
}

// responsePacket は、長さの欄を除いたサーバーの応答である。
func responsePacket(packetType byte, requestID uint32, body ...[]byte) []byte {
	packet := binary.BigEndian.AppendUint32([]byte{packetType}, requestID)
	for _, part := range body {
		packet = append(packet, part...)
	}
	return packet
}

func TestClosingAFileWithTheSameHandleDoesNotLiftTheLimitOfAFolderStillBeingListed(t *testing.T) {
	limit := newDirectoryListingLimit()
	// ハンドルの文字列はサーバーが決める。開いたフォルダとファイルに、同じ "h" を返せる。
	limit.observeRequest(requestFrame(sftpOpendirPacket, 1, sftpString("/large")))
	limit.observeResponse(responsePacket(sftpHandlePacket, 1, sftpString("h")))
	limit.observeRequest(requestFrame(sftpOpenPacket, 2, sftpString("/other"), make([]byte, 8)))
	limit.observeResponse(responsePacket(sftpHandlePacket, 2, sftpString("h")))

	limit.observeRequest(requestFrame(sftpReaddirPacket, 3, sftpString("h")))
	if status := limit.observeResponse(responsePacket(sftpNamesPacket, 3, binary.BigEndian.AppendUint32(nil, maxDirectoryEntries))); status != nil {
		t.Fatal("the listing was stopped before it went past the entry limit")
	}
	limit.observeRequest(requestFrame(sftpClosePacket, 4, sftpString("h")))

	limit.observeRequest(requestFrame(sftpReaddirPacket, 5, sftpString("h")))
	if status := limit.observeResponse(responsePacket(sftpNamesPacket, 5, binary.BigEndian.AppendUint32(nil, 1))); status == nil {
		t.Fatal("the listing went past the entry limit after a file with the same handle was closed")
	}
}
