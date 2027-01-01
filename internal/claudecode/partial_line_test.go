package claudecode

import "testing"

func TestPartInsideOneLineIsFollowedByTheLinesBeforeIt(t *testing.T) {
	// 1行の途中だけを読んだ部分。次に読む位置が部分の終わりのままだと、同じ所を読み続ける。
	const start = 4096
	conversation, err := conversationIn([]byte("1行の途中"), start)
	if err != nil {
		t.Fatal(err)
	}
	if !conversation.Earlier || conversation.Start != start {
		t.Fatalf("earlier = %v, start = %d, want true and %d", conversation.Earlier, conversation.Start, start)
	}
}
