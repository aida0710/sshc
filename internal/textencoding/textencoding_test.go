package textencoding_test

import (
	"bytes"
	"context"
	"io"
	"testing"
	"testing/iotest"
	"time"

	"sshc/internal/textencoding"
)

func TestNamesAreCanonicalised(t *testing.T) {
	for given, want := range map[string]textencoding.Name{
		"": textencoding.UTF8, "UTF8": textencoding.UTF8,
		"sjis": textencoding.ShiftJIS, "windows-31j": textencoding.ShiftJIS,
		"euc_jp": textencoding.EUCJP, "jis": textencoding.ISO2022JP,
	} {
		got, err := textencoding.Parse(given)
		if err != nil || got != want {
			t.Errorf("Parse(%q) = %q, %v; want %q", given, got, err, want)
		}
	}
	if _, err := textencoding.Parse("guess"); err == nil {
		t.Fatal("an unknown encoding was accepted")
	}
}

func TestShiftJISRoundTripsAcrossSmallReadsAndWrites(t *testing.T) {
	raw := &memoryStream{}
	wrapped, err := textencoding.Wrap(raw, textencoding.ShiftJIS)
	if err != nil {
		t.Fatal(err)
	}
	for _, part := range []string{"公", "告", "です"} {
		if _, err := wrapped.Write([]byte(part)); err != nil {
			t.Fatal(err)
		}
	}
	if got := raw.written.Bytes(); bytes.Equal(got, []byte("公告です")) || len(got) == 0 {
		t.Fatalf("wire bytes were not Shift_JIS: %x", got)
	}

	raw.read = bytes.NewReader(raw.written.Bytes())
	var decoded bytes.Buffer
	buffer := make([]byte, 1)
	for {
		count, readErr := wrapped.Read(buffer)
		decoded.Write(buffer[:count])
		if readErr != nil {
			if readErr != io.EOF {
				t.Fatal(readErr)
			}
			break
		}
	}
	if got := decoded.String(); got != "公告です" {
		t.Fatalf("decoded = %q", got)
	}
}

func TestWrapperPreservesTransportCapabilities(t *testing.T) {
	raw := &capableStream{memoryStream: memoryStream{}}
	wrapped, err := textencoding.Wrap(raw, textencoding.EUCJP)
	if err != nil {
		t.Fatal(err)
	}
	discarder := wrapped.(interface {
		DiscardPending(context.Context, time.Duration) error
	})
	if err := discarder.DiscardPending(context.Background(), time.Millisecond); err != nil {
		t.Fatal(err)
	}
	if err := wrapped.(interface{ SetWindowSize(uint16, uint16) error }).SetWindowSize(132, 43); err != nil {
		t.Fatal(err)
	}
	if _, err := wrapped.Write([]byte("公\r")); err != nil {
		t.Fatal(err)
	}
	if err := wrapped.(interface{ Flush() error }).Flush(); err != nil {
		t.Fatal(err)
	}
	if want := []byte{0xb8, 0xf8, '\r'}; !bytes.Equal(raw.writtenBeforeFlush, want) {
		t.Fatalf("written before Flush = %x, want %x", raw.writtenBeforeFlush, want)
	}
	if !raw.discarded || raw.width != 132 || raw.height != 43 {
		t.Fatalf("capabilities were not delegated: %#v", raw)
	}
}

func TestAnExpiredReadReturnsBeforeTheRestOfTheCharacterArrives(t *testing.T) {
	// 「受」は 8E F3。1バイト目のあとで読み取りの期限が切れ、2バイト目はその後に届く。
	raw := &expiringStream{reads: [][]byte{{0x8e}, nil, {0xf3}}}
	wrapped, err := textencoding.Wrap(raw, textencoding.ShiftJIS)
	if err != nil {
		t.Fatal(err)
	}
	if err := wrapped.(interface{ SetReadTimeout(time.Duration) error }).SetReadTimeout(time.Second); err != nil {
		t.Fatal(err)
	}
	if raw.timeout != time.Second {
		t.Fatalf("read timeout = %s, want %s", raw.timeout, time.Second)
	}
	buffer := make([]byte, 16)
	if count, err := wrapped.Read(buffer); count != 0 || err != nil {
		t.Fatalf("the expired Read returned %q, %v", buffer[:count], err)
	}
	if count, err := wrapped.Read(buffer); string(buffer[:count]) != "受" || err != nil {
		t.Fatalf("the next Read returned %q, %v", buffer[:count], err)
	}
	if count, err := wrapped.Read(buffer); count != 0 || err != io.EOF {
		t.Fatalf("the Read after the end returned %q, %v", buffer[:count], err)
	}
}

func TestWrappingAStreamWithoutReadTimeoutsDoesNotClaimThem(t *testing.T) {
	wrapped, err := textencoding.Wrap(&memoryStream{}, textencoding.ShiftJIS)
	if err != nil {
		t.Fatal(err)
	}
	if _, claims := wrapped.(interface{ SetReadTimeout(time.Duration) error }); claims {
		t.Fatal("the wrapper claims read timeouts that the stream does not have")
	}
}

var legacyEncodings = []textencoding.Name{textencoding.ShiftJIS, textencoding.EUCJP, textencoding.ISO2022JP}

// typedWithUnsupportedCharacters は、どの文字コードにもそのままでは無い文字（波ダッシュ、マイナス、
// 絵文字、正しくない UTF-8 のバイト）を挟んだ入力で、sentForUnsupportedCharacters は、置き換えて
// 送ったものを接続先の文字コードで読んだ文字列である。
const (
	typedWithUnsupportedCharacters = "公a〜b−c🎉d\xffe\n"
	sentForUnsupportedCharacters   = "公a～b－c〓d〓e\n"
)

func TestInteractiveInputContinuesAfterCharactersTheEncodingLacks(t *testing.T) {
	for _, name := range legacyEncodings {
		t.Run(string(name), func(t *testing.T) {
			encoded, err := textencoding.EncodeInteractiveReader(iotest.OneByteReader(bytes.NewBufferString(typedWithUnsupportedCharacters)), name)
			if err != nil {
				t.Fatal(err)
			}
			if got := decodeAll(t, encoded, name); got != sentForUnsupportedCharacters {
				t.Fatalf("the remote side reads %q, want %q", got, sentForUnsupportedCharacters)
			}
		})
	}
}

func TestInteractiveWritesContinueAfterCharactersTheEncodingLacks(t *testing.T) {
	for _, name := range legacyEncodings {
		t.Run(string(name), func(t *testing.T) {
			raw := &memoryStream{}
			wrapped, err := textencoding.WrapInteractive(raw, name)
			if err != nil {
				t.Fatal(err)
			}
			for _, typed := range []byte(typedWithUnsupportedCharacters) {
				if _, err := wrapped.Write([]byte{typed}); err != nil {
					t.Fatal(err)
				}
			}
			if got := decodeAll(t, &raw.written, name); got != sentForUnsupportedCharacters {
				t.Fatalf("the remote side reads %q, want %q", got, sentForUnsupportedCharacters)
			}
		})
	}
}

func TestUnattendedInputStopsAtACharacterTheEncodingLacks(t *testing.T) {
	for _, name := range legacyEncodings {
		t.Run(string(name), func(t *testing.T) {
			encoded, err := textencoding.EncodeReader(bytes.NewBufferString("rm 🎉"), name)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := io.ReadAll(encoded); err == nil {
				t.Fatal("EncodeReader sent different text without an error")
			}
			wrapped, err := textencoding.Wrap(&memoryStream{}, name)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := wrapped.Write([]byte("rm 🎉")); err == nil {
				t.Fatal("Wrap sent different text without an error")
			}
		})
	}
}

// decodeAll は、接続先の文字コードのバイトを最後まで読み、UTF-8 にして返す。
func decodeAll(t *testing.T, encoded io.Reader, name textencoding.Name) string {
	t.Helper()
	decoded, err := textencoding.DecodeReader(encoded, name)
	if err != nil {
		t.Fatal(err)
	}
	text, err := io.ReadAll(decoded)
	if err != nil {
		t.Fatal(err)
	}
	return string(text)
}

type memoryStream struct {
	read    io.Reader
	written bytes.Buffer
	closed  bool
}

func (stream *memoryStream) Read(buffer []byte) (int, error) {
	if stream.read == nil {
		return 0, io.EOF
	}
	return stream.read.Read(buffer)
}
func (stream *memoryStream) Write(buffer []byte) (int, error) { return stream.written.Write(buffer) }
func (stream *memoryStream) Close() error                     { stream.closed = true; return nil }

type capableStream struct {
	memoryStream
	discarded          bool
	writtenBeforeFlush []byte
	width, height      uint16
}

func (stream *capableStream) DiscardPending(context.Context, time.Duration) error {
	stream.discarded = true
	return nil
}
func (stream *capableStream) Flush() error {
	stream.writtenBeforeFlush = bytes.Clone(stream.written.Bytes())
	return nil
}
func (stream *capableStream) SetWindowSize(width, height uint16) error {
	stream.width, stream.height = width, height
	return nil
}

// expiringStream は、reads を順に返す。nil の要素は、読み取りの期限が切れたことを表す。
type expiringStream struct {
	memoryStream
	reads   [][]byte
	timeout time.Duration
}

func (stream *expiringStream) Read(buffer []byte) (int, error) {
	if len(stream.reads) == 0 {
		return 0, io.EOF
	}
	next := stream.reads[0]
	stream.reads = stream.reads[1:]
	return copy(buffer, next), nil
}

func (stream *expiringStream) SetReadTimeout(timeout time.Duration) error {
	stream.timeout = timeout
	return nil
}
