package claudecode

import (
	"bufio"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
)

// ErrNoImage は、その場所に、画面に出せる画像が無いことを表す。
var ErrNoImage = errors.New("claudecode: no image at that place of the transcript")

// shownImageTypes は、画面に出す画像の種類である。ブラウザが画像として描くものだけを通し、SVG のように
// 中でスクリプトを動かせる種類は通さない。
var shownImageTypes = map[string]bool{"image/png": true, "image/jpeg": true, "image/gif": true, "image/webp": true}

// imageLineReadBytes は、画像のある行を読むときに、1度に読む大きさである。画像の行は数 MiB になり、SFTP では1度の
// 読み取りが往復になるので、大きく読んで往復を減らす。
const imageLineReadBytes = 1 << 20

// ReadImage は、記録から、id の画像の種類と中身を読む。id は、会話の項目の Image.ID である。
func (t Transcript) ReadImage(id string) (mediaType string, contents []byte, err error) {
	offset, blocks, ok := parseImageID(id)
	if !ok {
		return "", nil, ErrNoImage
	}
	file, err := t.files.OpenAt(t.path, offset)
	if err != nil {
		return "", nil, errors.Join(ErrNoTranscript, err)
	}
	defer file.Close()
	raw, _, _, err := readLine(bufio.NewReaderSize(file, imageLineReadBytes))
	if err != nil && !errors.Is(err, io.EOF) {
		return "", nil, err
	}
	var line transcriptLine
	if json.Unmarshal(raw, &line) != nil {
		return "", nil, ErrNoImage
	}
	// 作業の途中で受け取った発言の画像は、発言の行とは別の場所にある。
	content, ok := line.userContent()
	if !ok {
		return "", nil, ErrNoImage
	}
	var block contentBlock
	for _, index := range blocks {
		listed := blocksOf(content)
		if index >= len(listed) {
			return "", nil, ErrNoImage
		}
		block = listed[index]
		content = block.Content
	}
	if block.Type != "image" || block.Source.Type != "base64" || !shownImageTypes[block.Source.MediaType] {
		return "", nil, ErrNoImage
	}
	contents, err = base64.StdEncoding.DecodeString(block.Source.Data)
	if err != nil {
		return "", nil, ErrNoImage
	}
	// 種類は、記録が名乗ったものではなく、中身から決まったものを返す。名乗りはバイト列について何も保証しない。
	mediaType = http.DetectContentType(contents)
	if !shownImageTypes[mediaType] {
		return "", nil, ErrNoImage
	}
	return mediaType, contents, nil
}

// parseImageID は、画像の ID（行の位置と、ブロックの番号を - でつないだもの）を読む。番号は1つ（発言の画像）か
// 2つ（道具の結果の中の画像）である。
func parseImageID(id string) (offset int64, blocks []int, ok bool) {
	parts := strings.Split(id, "-")
	if len(parts) < 2 || len(parts) > 3 {
		return 0, nil, false
	}
	offset, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || offset < 0 {
		return 0, nil, false
	}
	for _, part := range parts[1:] {
		index, err := strconv.Atoi(part)
		if err != nil || index < 0 {
			return 0, nil, false
		}
		blocks = append(blocks, index)
	}
	return offset, blocks, true
}
