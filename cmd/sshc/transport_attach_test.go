package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"sshc/internal/streamrun"
	"sshc/internal/telnet"
	"sshc/internal/textencoding"
	"testing"
	"time"
)

// telnetDeliveryLimit は、送った文字が偽の Telnet サーバに届くまで待つ上限である。届けば
// すぐ進む。届かないときに、テストを止めずに失敗させる。
const telnetDeliveryLimit = 10 * time.Second

type shortWriter struct{ bytes.Buffer }

func (writer *shortWriter) Write(payload []byte) (int, error) {
	if len(payload) > 2 {
		payload = payload[:2]
	}
	return writer.Buffer.Write(payload)
}

func TestCopyTransportInputWritesEveryByteAcrossShortWrites(t *testing.T) {
	var output shortWriter
	if err := copyTransportInput(&output, bytes.NewBufferString("abcdef")); !errors.Is(err, io.EOF) {
		t.Fatalf("error = %v", err)
	}
	if got := output.String(); got != "abcdef" {
		t.Fatalf("output = %q", got)
	}
}

func TestCopyTransportInputStopsAtLocalEscapeWithoutSendingIt(t *testing.T) {
	var output bytes.Buffer
	err := copyTransportInput(&output, bytes.NewReader([]byte{'a', 'b', transportEscapeByte, 'c'}))
	if !errors.Is(err, errLocalEscape) {
		t.Fatalf("error = %v", err)
	}
	if got := output.String(); got != "ab" {
		t.Fatalf("output = %q", got)
	}
}

func TestWriteTransportAllRejectsZeroProgress(t *testing.T) {
	err := streamrun.WriteAll(writerFunc(func([]byte) (int, error) { return 0, nil }), []byte("x"))
	if !errors.Is(err, io.ErrShortWrite) {
		t.Fatalf("error = %v", err)
	}
}

type writerFunc func([]byte) (int, error)

func (function writerFunc) Write(payload []byte) (int, error) { return function(payload) }

func TestTelnetEnterReachesTheServerBeforeTheNextKeyInEveryEncoding(t *testing.T) {
	for _, encoding := range []textencoding.Name{
		textencoding.UTF8, textencoding.ShiftJIS, textencoding.EUCJP, textencoding.ISO2022JP,
	} {
		t.Run(string(encoding), func(t *testing.T) {
			stream, server := openPipedTelnet(t, encoding)
			forwarded := make(chan error, 1)
			go func() { forwarded <- forwardTransportInput(stream, []byte{'\r'}) }()

			if got := readFromTelnetClient(t, server, 2); got != "\r\n" {
				t.Fatalf("server received %q, want CR LF", got)
			}
			if err := <-forwarded; err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestTypingACharacterTheEncodingLacksKeepsTheConnectionOpen(t *testing.T) {
	stream, server := openPipedTelnet(t, textencoding.ShiftJIS)
	forwarded := make(chan error, 1)
	go func() { forwarded <- forwardTransportInput(stream, []byte("🎉x")) }()

	// 絵文字は「〓」（81 AC）になり、続きの入力も届く。
	if got := readFromTelnetClient(t, server, 3); got != "\x81\xacx" {
		t.Fatalf("server received %q", got)
	}
	if err := <-forwarded; err != nil {
		t.Fatal(err)
	}
}

// openPipedTelnet は、メモリ上の接続で偽のサーバとつながった Telnet のストリームを開く。
func openPipedTelnet(t *testing.T, encoding textencoding.Name) (duplexStream, net.Conn) {
	t.Helper()
	client, server := net.Pipe()
	t.Cleanup(func() { _ = server.Close() })
	dialer := telnet.Dialer{DialContext: func(context.Context, string, string) (net.Conn, error) { return client, nil }}
	called := defaultTransportInvocation(transportTelnet, false)
	called.Target = "pelican:23"
	called.Encoding = encoding
	stream, err := openTransport(context.Background(), called, transportDependencies{
		dialTelnet: func(ctx context.Context, config telnet.Config) (duplexStream, error) {
			return dialer.Dial(ctx, config)
		},
	})
	if err != nil {
		_ = client.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = stream.Close() })
	return stream, server
}

// readFromTelnetClient は、偽のサーバに届いた最初の count バイトを返す。
func readFromTelnetClient(t *testing.T, server net.Conn, count int) string {
	t.Helper()
	if err := server.SetReadDeadline(time.Now().Add(telnetDeliveryLimit)); err != nil {
		t.Fatal(err)
	}
	received := make([]byte, count)
	read, err := io.ReadFull(server, received)
	if err != nil {
		t.Fatalf("server received only %q: %v", received[:read], err)
	}
	return string(received)
}
