package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"

	"sshc/internal/api"
	"sshc/internal/httpserver"
)

// terminalConversationRequest は、Claude Code の会話のどこを読むかである。
type terminalConversationRequest struct {
	// ID は、会話そのものではなく、claude --resume に渡す会話の番号を読む。
	ID bool
	// Before は、前の答えの cursor である。付けると、その位置より前を読む。
	Before string
}

var terminalConversationOptions = commandOptions{command: "terminal conversation", options: []commandOption{
	switchOption("--id"), valueOption("--before"), jsonOption,
}}

func readTerminalConversationOptions(args []string, parsed *terminalInvocation) error {
	arguments, err := terminalConversationOptions.parseWithoutPositionals(args)
	if err != nil {
		return err
	}
	before, hasBefore := arguments.value("--before")
	if hasBefore && (before == "" || strings.Trim(before, "0123456789") != "") {
		return fmt.Errorf("terminal conversation --before requires a cursor from an earlier answer")
	}
	if hasBefore && arguments.has("--id") {
		return fmt.Errorf("terminal conversation cannot combine --id and --before")
	}
	parsed.Conversation = terminalConversationRequest{ID: arguments.has("--id"), Before: before}
	parsed.JSON = arguments.has("--json")
	return nil
}

// claudeCodeConversation は、セッションの前面の Claude Code とユーザーの会話である。
type claudeCodeConversation struct{ api.TerminalConversation }

func (conversation claudeCodeConversation) writeHuman(stdout io.Writer) {
	if conversation.Earlier && conversation.Cursor != nil {
		fmt.Fprintf(stdout, "Earlier entries: --before %s\n\n", *conversation.Cursor)
	}
	for _, entry := range conversation.Entries {
		if entry.Tool != nil {
			fmt.Fprintf(stdout, "[%s] %s (%s)\n\n", safeTerminalCell(entry.Tool.Name), safeTerminalCell(entry.Tool.Summary), entry.Tool.State)
			continue
		}
		writeConversationText(stdout, string(entry.Kind), optionalString(entry.Text))
	}
	for _, queued := range conversation.Queued {
		writeConversationText(stdout, "queued", queued)
	}
}

// writeConversationText は、発言を行ごとに出す。発言に入っている制御文字を、ターミナルに解釈させない。
func writeConversationText(stdout io.Writer, speaker, text string) {
	fmt.Fprintf(stdout, "%s:\n", speaker)
	for line := range strings.SplitSeq(strings.TrimRight(text, "\n"), "\n") {
		fmt.Fprintf(stdout, "  %s\n", safeTerminalCell(line))
	}
	fmt.Fprintln(stdout)
}

// claudeCodeConversationID は、会話の番号（Claude Code の言うセッション ID）である。
type claudeCodeConversationID struct{ api.TerminalConversationID }

func (conversation claudeCodeConversationID) writeHuman(stdout io.Writer) {
	fmt.Fprintln(stdout, conversation.Id)
}

func readTerminalConversation(
	ctx context.Context, engine *engineAPI, sessionID string, request terminalConversationRequest,
) (terminalHumanResult, error) {
	path := terminalSessionPath(sessionID) + "/conversation"
	if request.ID {
		var conversation claudeCodeConversationID
		err := engine.getJSON(ctx, path+"/id", &conversation)
		return conversation, err
	}
	if request.Before != "" {
		path += "?before=" + url.QueryEscape(request.Before)
	}
	var conversation claudeCodeConversation
	err := engine.getJSON(ctx, path, &conversation)
	return conversation, err
}

func readTerminalAttachImage(args []string, parsed *terminalInvocation) error {
	arguments, err := commandOptions{command: "terminal attach-image", options: []commandOption{jsonOption}}.parse(args)
	if err != nil {
		return err
	}
	if len(arguments.positionals) != 1 || arguments.positionals[0] == "" {
		return fmt.Errorf("terminal attach-image requires one image file")
	}
	parsed.ImagePath, parsed.JSON = arguments.positionals[0], arguments.has("--json")
	return nil
}

// attachedImage は、Claude Code が動くマシンに書いた画像の場所である。
type attachedImage struct {
	api.TerminalConversationAttachedImage
}

func (image attachedImage) writeHuman(stdout io.Writer) {
	fmt.Fprintln(stdout, safeTerminalCell(image.Path))
}

// attachTerminalImage は、このマシンの画像を、セッションの Claude Code が動くマシン（SSH なら接続先）のファイルに書く。
func attachTerminalImage(ctx context.Context, engine *engineAPI, sessionID, imagePath string) (attachedImage, error) {
	image, err := os.Open(imagePath)
	if err != nil {
		return attachedImage{}, errTerminalImageUnreadable
	}
	defer func() { _ = image.Close() }()
	// engine も同じ上限で断る。大きなファイルを間違えて渡したときに、全部を送ってから断られないようにする。
	info, err := image.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return attachedImage{}, errTerminalImageUnreadable
	}
	if info.Size() > httpserver.MaxConversationImageBodyCeiling {
		return attachedImage{}, errTerminalImageTooLarge
	}
	response, err := engine.doRaw(ctx, http.MethodPost, terminalSessionPath(sessionID)+"/conversation/images", "application/octet-stream", image)
	if err != nil {
		return attachedImage{}, err
	}
	var attached attachedImage
	err = decodeEngineJSONResponse(response, &attached)
	return attached, err
}
