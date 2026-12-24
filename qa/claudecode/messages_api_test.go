//go:build claude_code_qa && unix

package claudecode

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
)

// toolUse は、モデルの代わりに返すツールの呼び出しである。
type toolUse struct {
	name  string
	input any
}

// messagesRequest は、Messages API への依頼のうち、返事を決めるのに読む所である。
type messagesRequest struct {
	Model    string            `json:"model"`
	Stream   bool              `json:"stream"`
	Tools    []json.RawMessage `json:"tools"`
	Messages []json.RawMessage `json:"messages"`
	System   json.RawMessage   `json:"system"`
}

// toolResults は、ツールの結果が何回届いたかを数える。
func (r messagesRequest) toolResults() int {
	count := 0
	for _, message := range r.Messages {
		count += strings.Count(string(message), `"type":"tool_result"`)
	}
	return count
}

// messagesHandler は、Anthropic の Messages API の代わりに答える。reply は、会話の本筋の依頼への返事を決める。
// ツールの呼び出しを返さなければ、短い文で終える。
func messagesHandler(reply func(request messagesRequest) *toolUse) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request messagesRequest
		if r.Method != http.MethodPost || json.NewDecoder(r.Body).Decode(&request) != nil {
			http.NotFound(w, r)
			return
		}
		if strings.Contains(r.URL.Path, "count_tokens") {
			writeJSON(w, map[string]int{"input_tokens": 10})
			return
		}
		// 題を付ける依頼のように、ツールを渡さない依頼は、会話の本筋ではない。
		var call *toolUse
		if len(request.Tools) > 0 {
			call = reply(request)
		}
		writeMessage(w, request, call)
	})
}

func writeMessage(w http.ResponseWriter, request messagesRequest, call *toolUse) {
	message := startedMessage(request)
	if !request.Stream {
		message["content"] = []any{map[string]string{"type": "text", "text": "ok"}}
		message["stop_reason"] = "end_turn"
		writeJSON(w, message)
		return
	}
	block, delta, stopReason := any(map[string]string{"type": "text", "text": ""}),
		any(map[string]string{"type": "text_delta", "text": "Done."}), "end_turn"
	if call != nil {
		input, _ := json.Marshal(call.input)
		block = map[string]any{
			"type": "tool_use", "id": fmt.Sprintf("toolu_%d", request.toolResults()+1), "name": call.name, "input": map[string]any{},
		}
		delta, stopReason = map[string]string{"type": "input_json_delta", "partial_json": string(input)}, "tool_use"
	}
	w.Header().Set("Content-Type", "text/event-stream")
	for _, event := range []map[string]any{
		{"type": "message_start", "message": message},
		{"type": "content_block_start", "index": 0, "content_block": block},
		{"type": "content_block_delta", "index": 0, "delta": delta},
		{"type": "content_block_stop", "index": 0},
		{"type": "message_delta", "delta": map[string]any{"stop_reason": stopReason, "stop_sequence": nil}, "usage": message["usage"]},
		{"type": "message_stop"},
	} {
		writeEvent(w, event)
	}
}

// stopsWritingAfter は、返事の reply までを流し、続きを流さない Messages API である。
func stopsWritingAfter(reply string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request messagesRequest
		if json.NewDecoder(r.Body).Decode(&request) != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		writeEvent(w, map[string]any{"type": "message_start", "message": startedMessage(request)})
		writeEvent(w, map[string]any{"type": "content_block_start", "index": 0, "content_block": map[string]string{"type": "text", "text": ""}})
		writeEvent(w, map[string]any{"type": "content_block_delta", "index": 0, "delta": map[string]string{"type": "text_delta", "text": reply}})
		_ = http.NewResponseController(w).Flush()
		<-r.Context().Done()
	})
}

// startedMessage は、まだ中身の無い返事である。
func startedMessage(request messagesRequest) map[string]any {
	return map[string]any{
		"id": "msg_1", "type": "message", "role": "assistant", "model": request.Model, "content": []any{},
		"stop_reason": nil, "stop_sequence": nil, "usage": map[string]int{"input_tokens": 1, "output_tokens": 1},
	}
}

func writeEvent(w http.ResponseWriter, event map[string]any) {
	body, _ := json.Marshal(event)
	_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event["type"], body)
}

func writeJSON(w http.ResponseWriter, body any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(body)
}

func writeError(w http.ResponseWriter, kind, message string) {
	writeJSON(w, map[string]any{"type": "error", "error": map[string]string{"type": kind, "message": message}})
}
