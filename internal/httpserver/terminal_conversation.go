package httpserver

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/claudecode"
)

// Conversation は、セッションの前面の Claude Code とユーザーの会話を答える。画面はこれをチャットの形で出す。
// ブラウザが指定するのはセッションだけで、どの記録を読むかは、そのセッションの PTY が動かしているプロセスから
// ここで決める。ブラウザは SFTP のプレビューでローカルのファイルをすでに読めるので、この答えが新しく見せる
// ものは無い。
func (h TerminalHandlers) Conversation(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	session, ok := h.Registry.Lookup(id)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	transcript, err := h.foregroundTranscript(session.ForegroundProcess())
	if errors.Is(err, claudecode.ErrNoTranscript) {
		return problem(c, http.StatusConflict, "terminal_conversation_unavailable")
	}
	if err != nil {
		return err
	}
	// 画面は数秒ごとに聞き直す。伸びていない記録は読み直さない。
	if shown := c.QueryParam("revision"); shown != "" {
		revision, err := claudecode.Revision(transcript)
		if err == nil && revision == shown {
			return c.JSON(http.StatusOK, api.TerminalConversation{Revision: revision, Unchanged: true, Entries: []api.TerminalConversationEntry{}})
		}
	}
	conversation, err := claudecode.ReadConversation(transcript)
	if errors.Is(err, claudecode.ErrNoTranscript) {
		return problem(c, http.StatusConflict, "terminal_conversation_unavailable")
	}
	if err != nil {
		return err
	}
	answer, err := boundedConversationAnswer(conversationView(conversation))
	if err != nil {
		return err
	}
	return c.JSONBlob(http.StatusOK, answer)
}

// maximumConversationAnswerBytes は、会話の答えの JSON の大きさの上限である。リモートセッションでは、転送を
// 中継している接続先への取り次ぎが、答えを 1 MiB までしか読まない（remoteengine の maxCalledAnswer）。JSON は
// 改行や記号を数バイトに書き直すので、元のバイト数ではなく、書き出したあとのバイト数で収める。
const maximumConversationAnswerBytes = 768 << 10

// boundedConversationAnswer は、会話を JSON にする。maximumConversationAnswerBytes を超えるあいだ、古い半分を
// 落とす。いちばん新しい項目は、それだけで超えていても返す（項目1つの上限は、書き直しを入れても収まる）。
func boundedConversationAnswer(conversation api.TerminalConversation) ([]byte, error) {
	for {
		encoded, err := json.Marshal(conversation)
		if err != nil {
			return nil, err
		}
		if len(encoded) <= maximumConversationAnswerBytes || len(conversation.Entries) <= 1 {
			return encoded, nil
		}
		conversation.Entries = conversation.Entries[(len(conversation.Entries)+1)/2:]
		conversation.Earlier = true
	}
}

// foregroundTranscript は、前面のプロセスが Claude Code なら、その会話の記録の場所を返す。
func (h TerminalHandlers) foregroundTranscript(processID int, running bool) (string, error) {
	if !running {
		return "", claudecode.ErrNoTranscript
	}
	configDirectory := h.ClaudeCodeDirectory
	if configDirectory == nil {
		configDirectory = claudecode.ConfigDirectory
	}
	directory, err := configDirectory()
	if err != nil {
		return "", errors.Join(claudecode.ErrNoTranscript, err)
	}
	return claudecode.TranscriptPath(directory, processID)
}

func conversationView(conversation claudecode.Conversation) api.TerminalConversation {
	entries := make([]api.TerminalConversationEntry, 0, len(conversation.Entries))
	for _, entry := range conversation.Entries {
		view := api.TerminalConversationEntry{Id: entry.ID, Kind: api.TerminalConversationEntryKind(entry.Kind)}
		if entry.Tool == nil {
			view.Text = &entry.Text
		} else {
			view.Tool = &api.TerminalConversationToolCall{
				Name:       entry.Tool.Name,
				Summary:    entry.Tool.Summary,
				Detail:     entry.Tool.Detail,
				DetailKind: api.TerminalConversationToolCallDetailKind(entry.Tool.DetailKind),
				Output:     entry.Tool.Output,
				State:      api.TerminalConversationToolCallState(entry.Tool.State),
			}
			if question := entry.Tool.Question; question != nil {
				view.Tool.Question = &api.TerminalConversationQuestion{Text: question.Text, Options: question.Options}
			}
		}
		entries = append(entries, view)
	}
	return api.TerminalConversation{
		Revision: conversation.Revision, Earlier: conversation.Earlier, Entries: entries,
		Model: optionalText(conversation.Model), Effort: optionalText(conversation.Effort), PermissionMode: optionalText(conversation.PermissionMode),
	}
}

// optionalText は、空の文字を「無い」として返す。
func optionalText(text string) *string {
	if text == "" {
		return nil
	}
	return &text
}
