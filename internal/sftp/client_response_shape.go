package sftp

import (
	"encoding/binary"
	"errors"
	"fmt"
	"sync"
)

const (
	sftpReadPacket     = 5
	sftpLstatPacket    = 7
	sftpFstatPacket    = 8
	sftpRealpathPacket = 16
	sftpStatPacket     = 17
	sftpReadlinkPacket = 19
	sftpDataPacket     = 103
	sftpStatusOK       = 0
	// sftpStatusCodeEnd は、STATUS の要求IDに続く status code の終わり。
	sftpStatusCodeEnd = sftpResponseHeaderBytes + 4
	// sftpReadLengthOffset は、READ の本文（要求IDから）のうち、ハンドルの後ろの offset（8バイト）を
	// 飛ばした所にある、求めるバイト数の欄。ハンドルの長さの分は、別に足す。
	sftpReadLengthOffset = 4 + 4 + 8
	// statvfsExtension は、成功の応答が EXTENDED_REPLY になる拡張のうち、pkg/sftp が送るもの。
	statvfsExtension = "statvfs@openssh.com"
)

// requestsAnsweredWithContents は、成功の応答が STATUS ではなく、中身（HANDLE・DATA・ATTRS・NAME）を
// 持つ要求の種類。
var requestsAnsweredWithContents = map[byte]bool{
	sftpOpenPacket: true, sftpReadPacket: true, sftpLstatPacket: true, sftpFstatPacket: true,
	sftpOpendirPacket: true, sftpReaddirPacket: true, sftpRealpathPacket: true, sftpStatPacket: true,
	sftpReadlinkPacket: true,
}

var errMalformedSFTPResponse = errors.New("malformed SFTP response")

// responseShapeCheck は、サーバーの応答を pkg/sftp へ渡す前に、pkg/sftp が読める形かを確かめる。
// 悪性のサーバーの応答で pkg/sftp か sshc が panic すると、recover の無い goroutine（一覧のリンクを
// 調べる goroutine や pkg/sftp の並列読み取り）では sshc エンジンのプロセスごと終わり、ほかの接続先の
// セッションも切れる。確かめるのは次の2つ。
//
//   - pkg/sftp v1.13 が範囲を確かめずに読む STATUS・HANDLE・DATA の欄があること。NAME と ATTRS は
//     preserveMetadataFlags が全体を読んで確かめる
//   - 中身を返すはずの要求に、中身の無い成功（STATUS の OK）が返らないこと。pkg/sftp はそれを
//     「エラーなし、結果は nil」として返し、呼び出し側が nil を使って panic する
//
// DATA は、READ で求めたバイト数を超えてはいけない（SFTP v3 の決まり）。pkg/sftp の File.WriteTo は、
// 求めた大きさのバッファを DATA の長さで切り出すので、超えると panic する。
//
// どちらも、答えを待っている要求を要求IDで覚えて確かめる。要求は呼び出し側の goroutine、応答は
// pkg/sftp の受信の goroutine から届くので、mutex で守る。
type responseShapeCheck struct {
	mutex sync.Mutex
	// awaited は、中身を返すはずの要求のうち、答えを待っているもの。
	awaited map[uint32]awaitedReply
}

// awaitedReply は、答えを待っている要求のうち、応答の形を確かめるのに使うもの。
type awaitedReply struct {
	packetType byte
	// readBytes は、READ で求めたバイト数。
	readBytes uint32
}

func newResponseShapeCheck() *responseShapeCheck {
	return &responseShapeCheck{awaited: make(map[uint32]awaitedReply)}
}

// observeRequest は、送る要求のうち、中身を返すはずのものを覚える。frame は長さの欄から始まる要求の
// 全体で、pkg/sftp が組み立てたもの。サーバーへ送る前に呼ぶので、応答より先に覚えている。
func (check *responseShapeCheck) observeRequest(frame []byte) {
	if check == nil || len(frame) < sftpFrameHeaderBytes+4 {
		return
	}
	packetType := frame[sftpFrameLengthBytes]
	body := frame[sftpFrameHeaderBytes:]
	awaited := awaitedReply{packetType: packetType}
	switch {
	case packetType == sftpReadPacket:
		readBytes, ok := requestedReadBytes(body)
		if !ok {
			return
		}
		awaited.readBytes = readBytes
	case packetType == sftpExtendedPacket:
		if extendedRequestName(body) != statvfsExtension {
			return
		}
	case !requestsAnsweredWithContents[packetType]:
		return
	}
	check.mutex.Lock()
	defer check.mutex.Unlock()
	check.awaited[binary.BigEndian.Uint32(body)] = awaited
}

// validateResponse は、packet（長さの欄を除いた応答）を pkg/sftp が読める形かを確かめる。読めなければ
// エラーを返し、attributeReader は応答を渡さずに接続を閉じる。
func (check *responseShapeCheck) validateResponse(packet []byte) error {
	if len(packet) < sftpResponseHeaderBytes {
		return fmt.Errorf("%w: no request ID", errMalformedSFTPResponse)
	}
	awaited, answersContents := check.takeAwaitedReply(binary.BigEndian.Uint32(packet[1:sftpResponseHeaderBytes]))
	switch packet[0] {
	case sftpStatusPacket:
		// メッセージと言語タグは、pkg/sftp が範囲を確かめて読み、無くても失敗にしない。それらを
		// 省くサーバーを断らないよう、status code までを求める。
		if len(packet) < sftpStatusCodeEnd {
			return fmt.Errorf("%w: STATUS without a status code", errMalformedSFTPResponse)
		}
		if answersContents && binary.BigEndian.Uint32(packet[sftpResponseHeaderBytes:]) == sftpStatusOK {
			return fmt.Errorf("%w: OK without the contents a request of type %d returns", errMalformedSFTPResponse, awaited.packetType)
		}
	case sftpHandlePacket:
		if _, ok := lengthPrefixedSize(packet[sftpResponseHeaderBytes:]); !ok {
			return fmt.Errorf("%w: HANDLE without a whole handle", errMalformedSFTPResponse)
		}
	case sftpDataPacket:
		size, ok := lengthPrefixedSize(packet[sftpResponseHeaderBytes:])
		if !ok {
			return fmt.Errorf("%w: DATA shorter than it declares", errMalformedSFTPResponse)
		}
		if !answersContents || awaited.packetType != sftpReadPacket {
			return fmt.Errorf("%w: DATA that answers no READ", errMalformedSFTPResponse)
		}
		if size > awaited.readBytes {
			return fmt.Errorf("%w: DATA of %d bytes for a READ of %d bytes", errMalformedSFTPResponse, size, awaited.readBytes)
		}
	}
	return nil
}

// takeAwaitedReply は、requestID が中身を返すはずの要求なら、それを返して忘れる。1つの要求への応答は
// 1つだけなので、どの種類の応答でも忘れる。
func (check *responseShapeCheck) takeAwaitedReply(requestID uint32) (awaitedReply, bool) {
	if check == nil {
		return awaitedReply{}, false
	}
	check.mutex.Lock()
	defer check.mutex.Unlock()
	awaited, found := check.awaited[requestID]
	delete(check.awaited, requestID)
	return awaited, found
}

// requestedReadBytes は、READ の本文（要求IDから）の、求めるバイト数を読む。
func requestedReadBytes(body []byte) (uint32, bool) {
	_, handle, ok := requestIDAndHandle(body)
	if !ok {
		return 0, false
	}
	lengthOffset := sftpReadLengthOffset + len(handle)
	if len(body) < lengthOffset+4 {
		return 0, false
	}
	return binary.BigEndian.Uint32(body[lengthOffset:]), true
}

// extendedRequestName は、EXTENDED の本文（要求IDから）の、拡張の名前を読む。読めなければ空。
func extendedRequestName(body []byte) string {
	const nameOffset = 4 // 要求ID。
	size, ok := lengthPrefixedSize(body[nameOffset:])
	if !ok {
		return ""
	}
	return string(body[nameOffset+4 : nameOffset+4+int(size)])
}

// lengthPrefixedSize は、body の先頭の長さ付きの欄が告げる長さを返す。告げた長さが body に収まらなければ
// false。DATA はダウンロードの中身なので、写さずに長さだけを確かめる。
func lengthPrefixedSize(body []byte) (uint32, bool) {
	if len(body) < 4 {
		return 0, false
	}
	size := binary.BigEndian.Uint32(body)
	return size, uint64(size) <= uint64(len(body)-4)
}
