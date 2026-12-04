package claudecode_test

import (
	"bytes"
	"encoding/base64"
	"errors"
	"testing"

	"sshc/internal/claudecode"
)

// onePixelPNG は、1ピクセルの PNG である。
var onePixelPNG = mustDecode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")

func mustDecode(encoded string) []byte {
	decoded, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		panic(err)
	}
	return decoded
}

func imageBlock(mediaType string, contents []byte) map[string]any {
	return map[string]any{"type": "image", "source": map[string]any{"type": "base64", "media_type": mediaType, "data": base64.StdEncoding.EncodeToString(contents)}}
}

func TestPromptCarriesTheImagesPastedWithIt(t *testing.T) {
	transcript, err := claudecode.FindTranscript(claudecode.LocalFiles{}, writeClaudeCode(t, 4242,
		userLine(t, "u1", "先に1行"),
		userLine(t, "u2", []map[string]any{{"type": "text", "text": "この画面を直して"}, imageBlock("image/png", onePixelPNG)}),
		userLine(t, "u3", []map[string]any{imageBlock("image/png", onePixelPNG)}),
	), claudecode.RunningProcess{ID: 4242})
	if err != nil {
		t.Fatal(err)
	}
	conversation, err := transcript.ReadConversation()
	if err != nil || len(conversation.Entries) != 3 {
		t.Fatalf("entries = %+v, %v", conversation.Entries, err)
	}
	withText, imageOnly := conversation.Entries[1], conversation.Entries[2]
	if withText.Text != "この画面を直して" || len(withText.Images) != 1 || len(imageOnly.Images) != 1 || imageOnly.Text != "" {
		t.Fatalf("prompts = %+v, %+v", withText, imageOnly)
	}
	mediaType, contents, err := transcript.ReadImage(withText.Images[0].ID)
	if err != nil || mediaType != "image/png" || !bytes.Equal(contents, onePixelPNG) {
		t.Fatalf("ReadImage() = %q, %d bytes, %v", mediaType, len(contents), err)
	}
}

func TestToolCallCarriesTheImagesInItsResult(t *testing.T) {
	transcript, err := claudecode.FindTranscript(claudecode.LocalFiles{}, writeClaudeCode(t, 4242,
		assistantLine(t, "a1", map[string]any{"type": "tool_use", "id": "toolu_1", "name": "Read", "input": map[string]any{"file_path": "/work/pelican/shot.png"}}),
		userLine(t, "u1", []map[string]any{{"type": "tool_result", "tool_use_id": "toolu_1", "content": []map[string]any{imageBlock("image/png", onePixelPNG)}}}),
	), claudecode.RunningProcess{ID: 4242})
	if err != nil {
		t.Fatal(err)
	}
	conversation, err := transcript.ReadConversation()
	if err != nil || len(conversation.Entries) != 1 || len(conversation.Entries[0].Images) != 1 {
		t.Fatalf("entries = %+v, %v", conversation.Entries, err)
	}
	if _, contents, err := transcript.ReadImage(conversation.Entries[0].Images[0].ID); err != nil || !bytes.Equal(contents, onePixelPNG) {
		t.Fatalf("ReadImage() = %d bytes, %v", len(contents), err)
	}
}

func TestOnlyWhatABrowserDrawsAsAnImageIsServed(t *testing.T) {
	transcript, err := claudecode.FindTranscript(claudecode.LocalFiles{}, writeClaudeCode(t, 4242,
		// 種類を PNG と名乗る HTML。
		userLine(t, "u1", []map[string]any{{"type": "text", "text": "これは？"}, imageBlock("image/png", []byte("<html><script>alert(1)</script></html>"))}),
		userLine(t, "u2", []map[string]any{{"type": "text", "text": "SVG"}, imageBlock("image/svg+xml", []byte("<svg xmlns='http://www.w3.org/2000/svg'/>"))}),
	), claudecode.RunningProcess{ID: 4242})
	if err != nil {
		t.Fatal(err)
	}
	conversation, err := transcript.ReadConversation()
	if err != nil || len(conversation.Entries) != 2 {
		t.Fatalf("entries = %+v, %v", conversation.Entries, err)
	}
	if len(conversation.Entries[1].Images) != 0 {
		t.Fatalf("an SVG was listed as an image: %+v", conversation.Entries[1].Images)
	}
	if _, _, err := transcript.ReadImage(conversation.Entries[0].Images[0].ID); !errors.Is(err, claudecode.ErrNoImage) {
		t.Fatalf("HTML named as a PNG = %v, want ErrNoImage", err)
	}
	for _, id := range []string{"", "0", "12-x", "999999-0", "0-0-0-0", "5-0"} {
		if _, _, err := transcript.ReadImage(id); !errors.Is(err, claudecode.ErrNoImage) {
			t.Fatalf("ReadImage(%q) = %v, want ErrNoImage", id, err)
		}
	}
}

func TestPromptSentWhileClaudeCodeWorksIsPartOfTheConversation(t *testing.T) {
	sentMidTurn := func(origin string, prompt any) string {
		return `{"type":"attachment","uuid":"q-` + origin + `","attachment":{"type":"queued_command","prompt":` + jsonOf(t, prompt) + `,"origin":{"kind":"` + origin + `"}}}`
	}
	transcript, err := claudecode.FindTranscript(claudecode.LocalFiles{}, writeClaudeCode(t, 4242,
		userLine(t, "u1", "直して"),
		sentMidTurn("human", []map[string]any{imageBlock("image/png", onePixelPNG), {"type": "text", "text": "こんな感じにして"}}),
		// 終わったタスクの知らせも同じ形で届くが、ユーザーの発言ではない。
		sentMidTurn("task-notification", "<task-notification>done</task-notification>"),
		`{"type":"attachment","uuid":"h1","attachment":{"type":"hook_success"}}`,
	), claudecode.RunningProcess{ID: 4242})
	if err != nil {
		t.Fatal(err)
	}
	conversation, err := transcript.ReadConversation()
	if err != nil || len(conversation.Entries) != 2 {
		t.Fatalf("entries = %+v, %v", conversation.Entries, err)
	}
	sent := conversation.Entries[1]
	if sent.Kind != claudecode.EntryPrompt || sent.Text != "こんな感じにして" || len(sent.Images) != 1 {
		t.Fatalf("prompt sent mid-turn = %+v", sent)
	}
	if _, contents, err := transcript.ReadImage(sent.Images[0].ID); err != nil || !bytes.Equal(contents, onePixelPNG) {
		t.Fatalf("ReadImage() = %d bytes, %v", len(contents), err)
	}
}
