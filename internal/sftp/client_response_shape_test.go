package sftp

import (
	"context"
	"encoding/binary"
	"io"
	"net"
	"testing"
)

// sftpReply は、偽のサーバーが1つの要求に返す応答のうち、要求IDを除いた部分（種類と本文）。
type sftpReply struct {
	packetType byte
	body       []byte
}

const (
	sftpVersionPacket       = 2
	sftpExtendedReplyPacket = 201
	// sftpVersion3 は、pkg/sftp が話す SFTP のバージョン。
	sftpVersion3 = 3
	// maxPendingScriptedRequests は、偽のサーバーがまだ答えていない要求を溜めておける数。pkg/sftp が
	// 同時に送る要求（File.WriteTo の並列読み取りで最大 64）より多くし、要求を読む側が止まらないようにする。
	maxPendingScriptedRequests = 256
)

// scriptedServerClient は、INIT に VERSION 3 で答え、そのあとの要求に replies を順に返す偽の SFTP
// サーバーへつないだ Client を返す。VERSION では posix-rename と statvfs の拡張を告げ、Replace と
// StatVFS もサーバーへ要求を送るようにする。replies を使い切ったら接続を閉じるので、応答を待つ操作も
// 終わる。
func scriptedServerClient(t testing.TB, replies []sftpReply) *Client {
	t.Helper()
	serverConnection, clientConnection := net.Pipe()
	// net.Pipe は、受け手が読むまで送り手を止める。応答を書いている間も要求を読み続けないと、壊れた応答で
	// 読むのをやめたクライアントが要求を書き終えられず、互いに待ち合って止まる。
	requests := make(chan []byte, maxPendingScriptedRequests)
	go readRequests(serverConnection, requests)
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer serverConnection.Close()
		if _, open := <-requests; !open {
			return
		}
		version := binary.BigEndian.AppendUint32([]byte{sftpVersionPacket}, sftpVersion3)
		version = append(version, sftpString("posix-rename@openssh.com")...)
		version = append(version, sftpString("1")...)
		version = append(version, sftpString(statvfsExtension)...)
		version = append(version, sftpString("2")...)
		if err := writeResponseFrame(serverConnection, version); err != nil {
			return
		}
		for _, reply := range replies {
			request, open := <-requests
			if !open {
				return
			}
			response := append([]byte{reply.packetType}, request[1:sftpResponseHeaderBytes]...)
			if err := writeResponseFrame(serverConnection, append(response, reply.body...)); err != nil {
				return
			}
		}
	}()
	client, err := newClientPipe(clientConnection, clientConnection)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = client.Close(); <-done })
	return client
}

// readRequests は、クライアントの要求を読み続けて requests へ送り、読めなくなったら requests を閉じる。
func readRequests(connection io.Reader, requests chan<- []byte) {
	defer close(requests)
	for {
		request, err := readRequestPacket(connection)
		if err != nil {
			return
		}
		requests <- request
	}
}

// readRequestPacket は、クライアントの要求を1つ読み、長さの欄を除いて返す。
func readRequestPacket(connection io.Reader) ([]byte, error) {
	var header [sftpFrameLengthBytes]byte
	if _, err := io.ReadFull(connection, header[:]); err != nil {
		return nil, err
	}
	packet := make([]byte, binary.BigEndian.Uint32(header[:]))
	if _, err := io.ReadFull(connection, packet); err != nil {
		return nil, err
	}
	if len(packet) < sftpResponseHeaderBytes {
		return nil, io.ErrUnexpectedEOF
	}
	return packet, nil
}

func writeResponseFrame(connection io.Writer, packet []byte) error {
	_, err := connection.Write(append(binary.BigEndian.AppendUint32(nil, uint32(len(packet))), packet...))
	return err
}

// regularFileAttributes は、大きさと通常のファイルの mode を持つ ATTRS の本文。
func regularFileAttributes(size uint64) []byte {
	body := binary.BigEndian.AppendUint32(nil, sftpSizeAttributes|sftpPermissionsAttributes)
	body = binary.BigEndian.AppendUint64(body, size)
	return binary.BigEndian.AppendUint32(body, 0o100644)
}

// dataBody は、length バイトと告げて、contents を続ける DATA の本文。
func dataBody(length uint32, contents []byte) []byte {
	return append(binary.BigEndian.AppendUint32(nil, length), contents...)
}

func TestALookupAnsweredWithAStatusWithoutACodeFailsWithoutPanicking(t *testing.T) {
	client := scriptedServerClient(t, []sftpReply{{packetType: sftpStatusPacket}})
	if _, err := client.Lstat("/srv/report.txt"); err == nil {
		t.Fatal("Lstat accepted a STATUS without a status code")
	}
}

func TestOpeningAFileAnsweredWithAHandleWithoutItsLengthFailsWithoutPanicking(t *testing.T) {
	client := scriptedServerClient(t, []sftpReply{{packetType: sftpHandlePacket}})
	if file, err := client.Open("/srv/report.txt"); err == nil {
		_ = file.Close()
		t.Fatal("Open accepted a HANDLE without a handle")
	}
}

// okStatusBody は、status code が OK（0）で、メッセージと言語タグが空の STATUS の本文。
func okStatusBody() []byte {
	return make([]byte, 3*4)
}

func TestALookupAnsweredWithAnOKStatusInsteadOfAttributesFails(t *testing.T) {
	client := scriptedServerClient(t, []sftpReply{{packetType: sftpStatusPacket, body: okStatusBody()}})
	if info, err := client.Lstat("/srv/report.txt"); err == nil {
		t.Fatalf("Lstat succeeded without attributes: %v", info)
	}
}

func TestOpeningAFileAnsweredWithAnOKStatusInsteadOfAHandleFails(t *testing.T) {
	client := scriptedServerClient(t, []sftpReply{{packetType: sftpStatusPacket, body: okStatusBody()}})
	if _, err := client.Open("/srv/report.txt"); err == nil {
		t.Fatal("Open succeeded without a handle")
	}
}

func TestReadingTheFreeSpaceAnsweredWithAnOKStatusInsteadOfTheStatisticsFails(t *testing.T) {
	client := scriptedServerClient(t, []sftpReply{{packetType: sftpStatusPacket, body: okStatusBody()}})
	if _, err := client.StatVFS("/srv"); err == nil {
		t.Fatal("StatVFS succeeded without the statistics")
	}
}

func TestReadingAFileAnsweredWithLessDataThanItDeclaresFailsWithoutPanicking(t *testing.T) {
	client := scriptedServerClient(t, []sftpReply{
		{packetType: sftpHandlePacket, body: sftpString("h")},
		{packetType: sftpDataPacket, body: dataBody(10, []byte("ab"))},
	})
	file, err := client.Open("/srv/report.txt")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if _, err := file.Read(make([]byte, 64)); err == nil {
		t.Fatal("Read accepted a DATA that declares more bytes than it carries")
	}
}

func TestDownloadingAFileAnsweredWithMoreDataThanRequestedFailsWithoutPanicking(t *testing.T) {
	// pkg/sftp の File.WriteTo は、要求1つで 32 KiB を求める。それより長い DATA を返す。
	const answeredBytes = 40 << 10
	client := scriptedServerClient(t, []sftpReply{
		{packetType: sftpHandlePacket, body: sftpString("h")},
		{packetType: sftpAttributesPacket, body: regularFileAttributes(1 << 20)},
		{packetType: sftpDataPacket, body: dataBody(answeredBytes, make([]byte, answeredBytes))},
	})
	file, err := client.Open("/srv/large.bin")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if _, err := file.(io.WriterTo).WriteTo(io.Discard); err == nil {
		t.Fatal("WriteTo accepted a DATA longer than the READ asked for")
	}
}

func TestListingALinkOnAServerThatAnswersWithAShortStatusLeavesTheLinkBroken(t *testing.T) {
	client := scriptedServerClient(t, []sftpReply{{packetType: sftpStatusPacket}})
	entries := []Entry{{Name: "current", Path: "/srv/current", Type: EntrySymlink}}
	// リンクの行き先は、リンクごとに起こす goroutine で調べる。ここで panic すると、recover する
	// 者がいないので、sshc エンジンのプロセスごと終わる。
	describeLinks(client, entries)
	if entries[0].TargetType != "" {
		t.Fatalf("the link target type = %q, want it unknown", entries[0].TargetType)
	}
}

// encodeScriptedReplies は、FuzzSFTPServerResponses の入力の形（種類、本文の長さ、本文の繰り返し）に
// replies を並べる。
func encodeScriptedReplies(replies ...sftpReply) []byte {
	var script []byte
	for _, reply := range replies {
		script = append(script, reply.packetType)
		script = binary.BigEndian.AppendUint32(script, uint32(len(reply.body)))
		script = append(script, reply.body...)
	}
	return script
}

// maxScriptedReplies は、fuzz の1つの入力で偽のサーバーが答える要求の数の上限。空の一覧を返し続ける
// 入力でも、ReadDir の繰り返しがすぐ終わるようにする。
const maxScriptedReplies = 64

func decodeScriptedReplies(script []byte) []sftpReply {
	const replyHeaderBytes = 1 + 4
	var replies []sftpReply
	for len(script) >= replyHeaderBytes && len(replies) < maxScriptedReplies {
		size := min(uint64(binary.BigEndian.Uint32(script[1:replyHeaderBytes])), uint64(len(script)-replyHeaderBytes))
		body := script[replyHeaderBytes : replyHeaderBytes+int(size)]
		replies = append(replies, sftpReply{packetType: script[0], body: body})
		script = script[replyHeaderBytes+int(size):]
	}
	return replies
}

// FuzzSFTPServerResponses は、サーバーがどんな応答を返しても、SFTP の操作が panic せずに返ることを
// 確かめる。panic が recover の無い goroutine で起きると、sshc エンジンのプロセスごと終わり、ほかの
// 接続先のセッションも切れる。偽のサーバーは、要求に正しい要求IDを付けて、入力から作った応答を順に返す。
func FuzzSFTPServerResponses(f *testing.F) {
	f.Add(encodeScriptedReplies(sftpReply{packetType: sftpStatusPacket}))
	f.Add(encodeScriptedReplies(sftpReply{packetType: sftpHandlePacket}))
	f.Add(encodeScriptedReplies(sftpReply{packetType: sftpStatusPacket, body: okStatusBody()}))
	f.Add(encodeScriptedReplies(
		sftpReply{packetType: sftpHandlePacket, body: sftpString("h")},
		sftpReply{packetType: sftpDataPacket, body: dataBody(10, []byte("ab"))},
	))
	f.Add(encodeScriptedReplies(
		sftpReply{packetType: sftpHandlePacket, body: sftpString("h")},
		sftpReply{packetType: sftpAttributesPacket, body: regularFileAttributes(1 << 20)},
		sftpReply{packetType: sftpDataPacket, body: dataBody(40<<10, make([]byte, 40<<10))},
	))
	f.Add(encodeScriptedReplies(sftpReply{packetType: sftpExtendedReplyPacket, body: []byte{0, 0, 0, 1}}))
	f.Add(encodeScriptedReplies(sftpReply{packetType: sftpNamesPacket, body: binary.BigEndian.AppendUint32(nil, 1)}))
	operations := []func(*Client) error{
		func(client *Client) error { _, err := client.Lstat("/srv/a"); return err },
		func(client *Client) error { _, err := client.ReadLink("/srv/a"); return err },
		func(client *Client) error { _, err := client.RealPath("/srv/a"); return err },
		func(client *Client) error { _, err := client.ReadDir(context.Background(), "/srv"); return err },
		func(client *Client) error { return client.Mkdir("/srv/a") },
		func(client *Client) error { return client.Remove("/srv/a") },
		func(client *Client) error { return client.Replace("/srv/a", "/srv/b") },
		func(client *Client) error { _, err := client.StatVFS("/srv"); return err },
		func(client *Client) error {
			file, err := client.Open("/srv/a")
			if err != nil {
				return err
			}
			defer file.Close()
			_, err = file.Read(make([]byte, 64))
			return err
		},
		func(client *Client) error {
			file, err := client.Open("/srv/a")
			if err != nil {
				return err
			}
			defer file.Close()
			_, err = file.(io.WriterTo).WriteTo(io.Discard)
			return err
		},
	}
	f.Fuzz(func(t *testing.T, script []byte) {
		replies := decodeScriptedReplies(script)
		for _, operation := range operations {
			_ = operation(scriptedServerClient(t, replies))
		}
	})
}
