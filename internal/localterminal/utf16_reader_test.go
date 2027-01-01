package localterminal

import (
	"io"
	"testing"
	"testing/iotest"
)

// readsOf は、reads を 1 回に 1 つずつ返し、そのあと io.EOF を返す utf16Reader を作る。
func readsOf(reads ...[]uint16) *utf16Reader {
	return &utf16Reader{readUnits: func(units []uint16) (int, error) {
		if len(reads) == 0 {
			return 0, io.EOF
		}
		count := copy(units, reads[0])
		if reads[0] = reads[0][count:]; len(reads[0]) == 0 {
			reads = reads[1:]
		}
		return count, nil
	}}
}

func TestUTF16InputIsReadAsTyped(t *testing.T) {
	for name, example := range map[string]struct {
		reads [][]uint16
		want  string
	}{
		"Ctrl+Zはほかの文字と同じく読める":        {[][]uint16{{'a'}, {0x1a}, {'b'}}, "a\x1ab"},
		"1回の読み取りの途中のCtrl+Zも読める":      {[][]uint16{{'a', 0x1a, 'b'}}, "a\x1ab"},
		"何も読まずに戻っても続きを読む":            {[][]uint16{{'a'}, {}, {'b'}}, "ab"},
		"日本語はUTF-8になる":               {[][]uint16{{0x516c, 0x544a}}, "公告"},
		"サロゲートペアは1文字になる":             {[][]uint16{{0xd83d, 0xde00}}, "\U0001f600"},
		"2回の読み取りに分かれたサロゲートペアも1文字になる": {[][]uint16{{'a', 0xd83d}, {0xde00, 'b'}}, "a\U0001f600b"},
		"組にならない前半は置換文字になり次の文字は残る":    {[][]uint16{{0xd83d, 'b'}}, "\ufffdb"},
		"組にならない後半は置換文字になる":           {[][]uint16{{0xde00, 'b'}}, "\ufffdb"},
	} {
		t.Run(name, func(t *testing.T) {
			got, err := io.ReadAll(readsOf(example.reads...))
			if err != nil {
				t.Fatal(err)
			}
			if string(got) != example.want {
				t.Fatalf("read %q, want %q", got, example.want)
			}
		})
	}
}

func TestUTF16InputIsNotLostWhenTheBufferIsSmallerThanACharacter(t *testing.T) {
	got, err := io.ReadAll(iotest.OneByteReader(readsOf([]uint16{0x516c, 0xd83d, 0xde00, 0x1a})))
	if err != nil {
		t.Fatal(err)
	}
	if want := "公\U0001f600\x1a"; string(got) != want {
		t.Fatalf("read %q, want %q", got, want)
	}
}
