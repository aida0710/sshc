package textencoding

import (
	"bytes"
	"io"

	"golang.org/x/text/transform"
)

// decodedChunkBytes は、変換前のバイトを1回に読む大きさ。transform.Reader の既定と同じにする。
const decodedChunkBytes = 4096

// decodingReader は、接続先の文字コードのバイトを読み、UTF-8 にして返す。
//
// transform.Reader を使わないのは、Telnet と Serial が読み取りの期限切れを (0, nil) で伝えるため
// である。transform.Reader はそれを呼び出し元に返さずに読み直し続けるので、期限が効かない。
type decodingReader struct {
	source io.Reader
	// decoder は、変換した UTF-8 を decoded に書く。文字の途中で切れた残りのバイトと、
	// ISO-2022-JP の今の文字集合を、読み取りをまたいで持つ。
	decoder *transform.Writer
	decoded bytes.Buffer
	// sourceErr は source が終わった理由である。decoded を返し終えてから呼び出し元に伝える。
	sourceErr error
	chunk     [decodedChunkBytes]byte
}

func newDecodingReader(source io.Reader, decoder transform.Transformer) *decodingReader {
	reader := &decodingReader{source: source}
	reader.decoder = transform.NewWriter(&reader.decoded, decoder)
	return reader
}

func (reader *decodingReader) Read(buffer []byte) (int, error) {
	if len(buffer) == 0 {
		return 0, nil
	}
	// 文字の途中までしか届かなかったときは、返す文字がまだ無い。(0, nil) は期限切れを表すので
	// 返さず、続きを読む。
	for reader.decoded.Len() == 0 {
		if reader.sourceErr != nil {
			return 0, reader.sourceErr
		}
		count, err := reader.source.Read(reader.chunk[:])
		if count == 0 && err == nil {
			return 0, nil
		}
		reader.sourceErr = err
		if decodeErr := reader.decode(reader.chunk[:count], err == io.EOF); decodeErr != nil {
			reader.sourceErr = decodeErr
		}
	}
	return reader.decoded.Read(buffer)
}

// decode は encoded を UTF-8 にして decoded に足す。last なら続きが来ないので、文字の途中で
// 終わった残りも U+FFFD にして足す。
func (reader *decodingReader) decode(encoded []byte, last bool) error {
	if _, err := reader.decoder.Write(encoded); err != nil {
		return err
	}
	if last {
		return reader.decoder.Close()
	}
	return nil
}
