package claudecode

import (
	"bytes"
	"errors"
	"io"
	"sync"
)

// tailOverlapBytes は、記録を読み足すときに、写しの終わりから読み直す長さである。読み直した所が写しと違えば、
// 記録は追記ではなく書き直されたので、写しを捨てる。会話の行は番号と時刻を含むので、この長さで見分けられる。
const tailOverlapBytes = 512

// transcriptTail は、SSH の接続先の会話の記録の、終わりの部分の写しである。画面は数秒ごとに記録を読み直すが、
// 記録は追記だけなので、前に読んだ所は SFTP で読み直さず、伸びた所だけを読み足す。
//
// 写しは、ReadConversation がふだん読む量（maximumTranscriptTailBytes）までにする。それより前を読む ReadEarlier と、
// 会話の項目が見つからずに前へ広げた ReadConversation は、写さずに接続先から読む。
type transcriptTail struct {
	mutex sync.Mutex
	path  string
	// start は、contents の先頭の、記録の中の位置である。
	start    int64
	contents []byte
}

// end は、写しの終わりの、記録の中の位置である。
func (t *transcriptTail) end() int64 { return t.start + int64(len(t.contents)) }

// refresh は、files の記録 path の今の終わりまでを写し、写しとその先頭の位置を返す。返した写しは、あとで
// 読み足しても書き換わらない。
func (t *transcriptTail) refresh(files Files, path string) ([]byte, int64, error) {
	t.mutex.Lock()
	defer t.mutex.Unlock()
	info, err := files.Stat(path)
	if err != nil {
		return nil, 0, err
	}
	size := info.Size()
	// 別の記録になった、縮んだ（書き直された）、写しより先が長すぎて途中を読む意味が無い、のどれかなら写し直す。
	if path != t.path || size < t.end() || size-t.end() > maximumTranscriptTailBytes {
		t.restart(path, size)
	}
	if err := t.readTo(files, size); err != nil {
		t.restart("", 0)
		return nil, 0, err
	}
	return t.contents, t.start, nil
}

// restart は、写しを捨て、記録 path の、大きさ size のときの終わりの部分から写し直すようにする。
func (t *transcriptTail) restart(path string, size int64) {
	t.path, t.start, t.contents = path, max(size-maximumTranscriptTailBytes, 0), nil
}

// readTo は、写しの終わりから、記録の位置 size までを読み足す。
func (t *transcriptTail) readTo(files Files, size int64) error {
	end := t.end()
	if size <= end {
		return nil
	}
	overlap := min(int64(len(t.contents)), tailOverlapBytes)
	reader, err := files.OpenAt(t.path, end-overlap)
	if err != nil {
		return err
	}
	defer reader.Close()
	// 大きさの分を1度に読むと、SFTP は読む要求を重ねて送る。
	read := make([]byte, size-end+overlap)
	count, err := io.ReadFull(reader, read)
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		return err
	}
	read = read[:count]
	if int64(count) < overlap || !bytes.Equal(read[:overlap], t.contents[int64(len(t.contents))-overlap:]) {
		t.restart(t.path, size)
		return t.readTo(files, size)
	}
	t.contents = append(t.contents, read[overlap:]...)
	if excess := int64(len(t.contents)) - maximumTranscriptTailBytes; excess > 0 {
		t.contents, t.start = t.contents[excess:], t.start+excess
	}
	return nil
}

// tailFiles は、会話の記録を、写しがある所は写しから読む Files である。ほかの操作は Files にそのまま渡す。
type tailFiles struct {
	Files
	tail *transcriptTail
}

func (f tailFiles) OpenAt(path string, offset int64) (io.ReadCloser, error) {
	contents, start, err := f.tail.refresh(f.Files, path)
	if err != nil {
		return nil, err
	}
	if offset < start || offset > start+int64(len(contents)) {
		return f.Files.OpenAt(path, offset)
	}
	return io.NopCloser(bytes.NewReader(contents[offset-start:])), nil
}
