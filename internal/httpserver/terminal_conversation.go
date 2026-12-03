package httpserver

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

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
	conversation, unchanged, err := readAskedConversation(transcript, c.QueryParam("before"), c.QueryParam("revision"))
	if errors.Is(err, errInvalidConversationCursor) {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if errors.Is(err, claudecode.ErrNoTranscript) {
		return problem(c, http.StatusConflict, "terminal_conversation_unavailable")
	}
	if err != nil {
		return err
	}
	if unchanged {
		return c.JSON(http.StatusOK, api.TerminalConversation{Revision: conversation.Revision, Unchanged: true, Entries: []api.TerminalConversationEntry{}, Queued: []string{}})
	}
	answer, err := boundedConversationAnswer(conversation)
	if err != nil {
		return err
	}
	return c.JSONBlob(http.StatusOK, answer)
}

// ConversationImage は、会話の項目に付いた画像1枚を返す。画像は記録の行の中にあり、大きいので、会話の答えには
// 入れず、画面が出すときに1枚ずつ取りに来る。ブラウザが指定するのはセッションと、会話の答えが渡した画像の ID
// だけで、読むのはそのセッションの Claude Code の記録に限る。
func (h TerminalHandlers) ConversationImage(c *echo.Context) error {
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
	mediaType, contents, err := claudecode.ReadImage(transcript, c.Param("image"))
	if errors.Is(err, claudecode.ErrNoImage) {
		return problem(c, http.StatusNotFound, "terminal_conversation_image_not_found")
	}
	if errors.Is(err, claudecode.ErrNoTranscript) {
		return problem(c, http.StatusConflict, "terminal_conversation_unavailable")
	}
	if err != nil {
		return err
	}
	return c.Blob(http.StatusOK, mediaType, contents)
}

// conversationImagesRoute は、チャットから送る画像を受け取る操作である。
const conversationImagesRoute = "/api/v1/terminal/sessions/:id/conversation/images"

// isConversationImagesPath は、path が conversationImagesRoute の形かを返す。
func isConversationImagesPath(path string) bool {
	session, found := strings.CutPrefix(path, "/api/v1/terminal/sessions/")
	if !found {
		return false
	}
	id, rest, found := strings.Cut(session, "/")
	return found && id != "" && rest == "conversation/images"
}

// MaxConversationImageBodyCeiling は、チャットから送る画像1枚の大きさの上限である。スマホの写真やスクリーン
// ショットが収まる。Claude Code は、読んだ画像を自分で縮めてから送る。
const MaxConversationImageBodyCeiling = int64(20 << 20)

// AttachConversationImage は、チャットから送る画像を、セッションのシェルが動くマシン（このエンジンのマシン）の
// ファイルに書き、その場所を答える。画面はその場所を Claude Code の入力欄に貼り付け、Claude Code が画像として読む。
// 書く場所と名前はここで決め、ブラウザからは受け取らない。
func (h TerminalHandlers) AttachConversationImage(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	session, ok := h.Registry.Lookup(id)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	// 画像を読めるのは、このマシンで動く Claude Code だけである。
	if _, err := h.foregroundTranscript(session.ForegroundProcess()); err != nil {
		if errors.Is(err, claudecode.ErrNoTranscript) {
			return problem(c, http.StatusConflict, "terminal_conversation_unavailable")
		}
		return err
	}
	contents, err := io.ReadAll(io.LimitReader(c.Request().Body, MaxConversationImageBodyCeiling+1))
	if err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if int64(len(contents)) > MaxConversationImageBodyCeiling {
		return problem(c, http.StatusRequestEntityTooLarge, "request_body_too_large")
	}
	attachedImageDirectory := h.AttachedImageDirectory
	if attachedImageDirectory == nil {
		attachedImageDirectory = claudecode.AttachedImageDirectory
	}
	directory, err := attachedImageDirectory()
	if err != nil {
		return err
	}
	path, err := claudecode.SaveAttachedImage(directory, contents)
	if errors.Is(err, claudecode.ErrNotAnImage) {
		return problem(c, http.StatusBadRequest, "terminal_conversation_not_an_image")
	}
	if err != nil {
		return err
	}
	return c.JSON(http.StatusCreated, api.TerminalConversationAttachedImage{Path: path})
}

// optionalText は、空でない文字だけを、答えに付ける値にする。
func optionalText(text string) *string {
	if text == "" {
		return nil
	}
	return &text
}

var errInvalidConversationCursor = errors.New("httpserver: the conversation cursor is not a position")

// readAskedConversation は、画面が聞いた部分の会話を読む。before があれば、その位置より前の部分。無ければ記録の
// 終わりの部分で、画面が持っている revision のままなら読まずに unchanged で答える（画面は数秒ごとに聞き直す）。
func readAskedConversation(transcript string, before string, shown string) (conversation claudecode.Conversation, unchanged bool, err error) {
	if before != "" {
		position, err := strconv.ParseInt(before, 10, 64)
		if err != nil || position <= 0 {
			return claudecode.Conversation{}, false, errInvalidConversationCursor
		}
		conversation, err := claudecode.ReadEarlier(transcript, position)
		return conversation, false, err
	}
	if shown != "" {
		if revision, err := claudecode.Revision(transcript); err == nil && revision == shown {
			return claudecode.Conversation{Revision: revision}, true, nil
		}
	}
	conversation, err = claudecode.ReadConversation(transcript)
	return conversation, false, err
}

// maximumConversationAnswerBytes は、会話の答えの JSON の大きさの上限である。リモートセッションでは、転送を
// 中継している接続先への取り次ぎが、答えを 1 MiB までしか読まない（remoteengine の maxCalledAnswer）。JSON は
// 改行や記号を数バイトに書き直すので、元のバイト数ではなく、書き出したあとのバイト数で収める。
const maximumConversationAnswerBytes = 768 << 10

// boundedConversationAnswer は、会話を JSON にする。maximumConversationAnswerBytes を超えるあいだ、古い半分を
// 落とす。いちばん新しい項目は、それだけで超えていても返す（項目1つの上限は、書き直しを入れても収まる）。
func boundedConversationAnswer(conversation claudecode.Conversation) ([]byte, error) {
	for {
		encoded, err := json.Marshal(conversationView(conversation))
		if err != nil {
			return nil, err
		}
		if len(encoded) <= maximumConversationAnswerBytes || len(conversation.Entries) <= 1 {
			return encoded, nil
		}
		conversation.Entries = conversation.Entries[(len(conversation.Entries)+1)/2:]
		conversation.Earlier = true
		conversation.Start = conversation.Entries[0].Offset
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
		if len(entry.Images) > 0 {
			images := make([]api.TerminalConversationImage, 0, len(entry.Images))
			for _, image := range entry.Images {
				images = append(images, api.TerminalConversationImage{Id: image.ID, MediaType: api.TerminalConversationImageMediaType(image.MediaType)})
			}
			view.Images = &images
		}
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
			if len(entry.Tool.Questions) > 0 {
				questions := make([]api.TerminalConversationQuestion, 0, len(entry.Tool.Questions))
				for _, question := range entry.Tool.Questions {
					questions = append(questions, api.TerminalConversationQuestion{Text: question.Text, Options: question.Options, MultiSelect: question.MultiSelect})
				}
				view.Tool.Questions = &questions
			}
		}
		entries = append(entries, view)
	}
	view := api.TerminalConversation{
		Revision: conversation.Revision, Earlier: conversation.Earlier, Entries: entries, Queued: conversation.Queued,
		Model: optionalText(conversation.Model), Effort: optionalText(conversation.Effort), PermissionMode: optionalText(conversation.PermissionMode),
	}
	if view.Queued == nil {
		view.Queued = []string{}
	}
	// それより前を読む位置は、前があるときだけ渡す。
	if conversation.Earlier && conversation.Start > 0 {
		cursor := strconv.FormatInt(conversation.Start, 10)
		view.Cursor = &cursor
	}
	return view
}
