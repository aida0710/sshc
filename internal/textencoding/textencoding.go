// Package textencoding converts terminal text between sshc's UTF-8 boundary
// and a legacy encoding used by a remote SSH, Serial, or Telnet endpoint.
package textencoding

import (
	"context"
	"errors"
	"io"
	"strings"
	"sync"
	"time"

	"golang.org/x/text/encoding"
	"golang.org/x/text/encoding/japanese"
	"golang.org/x/text/transform"
)

// Name is the canonical value stored in metadata and accepted by the CLI.
type Name string

const (
	UTF8      Name = "utf-8"
	ShiftJIS  Name = "shift_jis"
	EUCJP     Name = "euc-jp"
	ISO2022JP Name = "iso-2022-jp"
)

var ErrUnsupported = errors.New("unsupported terminal text encoding")

// Parse accepts canonical values plus common spellings, and always returns a
// canonical value. Empty means the UTF-8 default for persisted metadata.
func Parse(value string) (Name, error) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "", "utf8", "utf-8":
		return UTF8, nil
	case "sjis", "shift-jis", "shift_jis", "cp932", "windows-31j":
		return ShiftJIS, nil
	case "eucjp", "euc_jp", "euc-jp":
		return EUCJP, nil
	case "jis", "iso2022jp", "iso_2022_jp", "iso-2022-jp":
		return ISO2022JP, nil
	default:
		return "", ErrUnsupported
	}
}

func codec(name Name) (encoding.Encoding, error) {
	canonical, err := Parse(string(name))
	if err != nil {
		return nil, err
	}
	switch canonical {
	case UTF8:
		return nil, nil
	case ShiftJIS:
		return japanese.ShiftJIS, nil
	case EUCJP:
		return japanese.EUCJP, nil
	case ISO2022JP:
		return japanese.ISO2022JP, nil
	default:
		return nil, ErrUnsupported
	}
}

// DecodeReader exposes remote bytes as UTF-8.
func DecodeReader(source io.Reader, name Name) (io.Reader, error) {
	selected, err := codec(name)
	if err != nil {
		return nil, err
	}
	if selected == nil {
		return source, nil
	}
	return newDecodingReader(source, decoder(selected)), nil
}

// EncodeReader は、手元の UTF-8 を接続先の文字コードにして返す。文字コードに無い文字では
// エラーを返して終わる。人が見ていない処理で、違う文字になったコマンドを送らないためである。
func EncodeReader(source io.Reader, name Name) (io.Reader, error) {
	return readThrough(source, name, strictEncoder)
}

// EncodeInteractiveReader は、人がターミナルに入力する UTF-8 を、接続先の文字コードにする。
// 文字コードに無い文字は送れる文字に置き換え、続きの入力が届くようにする。
func EncodeInteractiveReader(source io.Reader, name Name) (io.Reader, error) {
	return readThrough(source, name, interactiveEncoder)
}

// DecodeWriter accepts remote bytes and writes UTF-8.
func DecodeWriter(destination io.Writer, name Name) (io.Writer, error) {
	return writeThrough(destination, name, decoder)
}

// chooseTransformer は、文字コードから、片方の向きの変換を作る。
type chooseTransformer func(encoding.Encoding) transform.Transformer

func decoder(selected encoding.Encoding) transform.Transformer { return selected.NewDecoder() }

func strictEncoder(selected encoding.Encoding) transform.Transformer { return selected.NewEncoder() }

func interactiveEncoder(selected encoding.Encoding) transform.Transformer {
	return substitutingEncoder{selected.NewEncoder()}
}

// readThrough は、source から読むバイトを変換する。UTF-8 は変換が要らないので source を返す。
func readThrough(source io.Reader, name Name, choose chooseTransformer) (io.Reader, error) {
	selected, err := codec(name)
	if err != nil {
		return nil, err
	}
	if selected == nil {
		return source, nil
	}
	return transform.NewReader(source, choose(selected)), nil
}

// writeThrough は、destination へ書くバイトを変換する。UTF-8 は変換が要らないので destination を返す。
func writeThrough(destination io.Writer, name Name, choose chooseTransformer) (io.Writer, error) {
	selected, err := codec(name)
	if err != nil {
		return nil, err
	}
	if selected == nil {
		return destination, nil
	}
	return transform.NewWriter(destination, choose(selected)), nil
}

// Wrap places conversion around an already protocol-clean byte stream. Telnet
// callers must wrap Conn, not the raw socket, so IAC negotiation is never fed
// to a Japanese text decoder.
//
// 書き込む文字が文字コードに無いときは、EncodeReader と同じ理由でエラーを返す。
func Wrap(stream io.ReadWriteCloser, name Name) (io.ReadWriteCloser, error) {
	return wrap(stream, name, strictEncoder)
}

// WrapInteractive は Wrap と同じ変換をするが、書き込む文字が文字コードに無いときは、断らずに
// 送れる文字へ置き換える。人が入力する接続に使う。
func WrapInteractive(stream io.ReadWriteCloser, name Name) (io.ReadWriteCloser, error) {
	return wrap(stream, name, interactiveEncoder)
}

func wrap(stream io.ReadWriteCloser, name Name, encoder chooseTransformer) (io.ReadWriteCloser, error) {
	canonical, err := Parse(string(name))
	if err != nil {
		return nil, err
	}
	if canonical == UTF8 {
		return stream, nil
	}
	reader, err := DecodeReader(stream, canonical)
	if err != nil {
		return nil, err
	}
	writer, err := writeThrough(stream, canonical, encoder)
	if err != nil {
		return nil, err
	}
	converted := &convertedStream{raw: stream, reader: reader, writer: writer}
	if limited, ok := stream.(readTimeoutSetter); ok {
		return &readTimeoutStream{convertedStream: converted, limited: limited}, nil
	}
	return converted, nil
}

// readTimeoutSetter は、次の Read を待つ長さを決められるストリーム。0 で期限を外す。
// 期限が切れた Read は (0, nil) を返す。
type readTimeoutSetter interface {
	SetReadTimeout(time.Duration) error
}

// readTimeoutStream は、変換前のストリームが SetReadTimeout を持つときの convertedStream である。
// streamrun は SetReadTimeout の有無で、出力が止んだかを確かめられる相手かを決める。持たない相手で
// 何もしない SetReadTimeout を見せると、確かめられると取り違えるので、型を分ける。
type readTimeoutStream struct {
	*convertedStream
	limited readTimeoutSetter
}

func (stream *readTimeoutStream) SetReadTimeout(timeout time.Duration) error {
	return stream.limited.SetReadTimeout(timeout)
}

type convertedStream struct {
	raw    io.ReadWriteCloser
	reader io.Reader
	writer io.Writer

	writeMutex sync.Mutex
	closeOnce  sync.Once
	closeErr   error
}

func (stream *convertedStream) Read(buffer []byte) (int, error) {
	return stream.reader.Read(buffer)
}

func (stream *convertedStream) Write(buffer []byte) (int, error) {
	stream.writeMutex.Lock()
	defer stream.writeMutex.Unlock()
	return stream.writer.Write(buffer)
}

// Flush は、変換前のストリームが溜めている送信の残りを送らせる。telnet.Conn は末尾の
// CR を次の Write か Flush まで溜めるので、これが無いと Enter が次のキーまで届かない。
// 変換の側に残る書きかけの文字は、続きの Write を待つのでここでは送らない。
func (stream *convertedStream) Flush() error {
	stream.writeMutex.Lock()
	defer stream.writeMutex.Unlock()
	flusher, ok := stream.raw.(interface{ Flush() error })
	if !ok {
		return nil
	}
	return flusher.Flush()
}

func (stream *convertedStream) Close() error {
	stream.closeOnce.Do(func() {
		var flush error
		if closer, ok := stream.writer.(io.Closer); ok {
			flush = closer.Close()
		}
		stream.closeErr = errors.Join(flush, stream.raw.Close())
	})
	return stream.closeErr
}

// DiscardPending preserves the automation capability of Serial and Telnet.
// It runs against raw bytes before any following decoded Read begins.
func (stream *convertedStream) DiscardPending(ctx context.Context, quiet time.Duration) error {
	discarder, ok := stream.raw.(interface {
		DiscardPending(context.Context, time.Duration) error
	})
	if !ok {
		return nil
	}
	return discarder.DiscardPending(ctx, quiet)
}

// SetWindowSize preserves Telnet NAWS through the conversion wrapper.
func (stream *convertedStream) SetWindowSize(width, height uint16) error {
	sizer, ok := stream.raw.(interface{ SetWindowSize(uint16, uint16) error })
	if !ok {
		return nil
	}
	return sizer.SetWindowSize(width, height)
}
