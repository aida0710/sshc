package httpserver

import (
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
	return c.JSON(http.StatusOK, conversationView(conversation))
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
