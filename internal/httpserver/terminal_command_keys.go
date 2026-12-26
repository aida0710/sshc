package httpserver

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strings"

	"sshc/internal/snippets"
	"sshc/internal/terminal"
)

// preparedInput は、送るコマンドかキーを確かめ、送る前に見せる形にする。キーはコマンドと同じ道で送る。確かめてから
// 送るまでにプロセスが入れ替わっていないことと、一度限りのトークンが、キーにも要るためである。
func (h TerminalHandlers) preparedInput(request terminalCommandPreviewRequest) (snippets.PreparedCommand, error) {
	if request.Keys == nil {
		return h.Snippets.PrepareTerminalCommand(snippets.CommandRequest{
			SnippetID: stringValue(request.SnippetId), Command: stringValue(request.Command), Inputs: request.Inputs,
		})
	}
	// キーに Enter を足すか（submit）や変数の値は意味を持たない。黙って捨てず、組み合わせを断る。
	if request.SnippetId != nil || request.Command != nil || request.Submit != nil || len(request.Inputs) != 0 {
		return snippets.PreparedCommand{}, terminal.ErrUnknownKey
	}
	return preparedKeys(*request.Keys)
}

func preparedKeys(keys []string) (snippets.PreparedCommand, error) {
	if len(keys) == 0 || len(keys) > terminal.MaxKeys {
		return snippets.PreparedCommand{}, terminal.ErrUnknownKey
	}
	// 送る列は、書く時点のカーソルキーのモードで決まる。ここでは名前だけを確かめる。
	if _, err := terminal.KeyInput(keys, false); err != nil {
		return snippets.PreparedCommand{}, err
	}
	encoded, err := json.Marshal(struct {
		Kind string   `json:"kind"`
		Keys []string `json:"keys"`
	}{Kind: "keys", Keys: keys})
	if err != nil {
		return snippets.PreparedCommand{}, err
	}
	digest := sha256.Sum256(encoded)
	evidence, display := hex.EncodeToString(digest[:]), strings.Join(keys, " ")
	return snippets.PreparedCommand{Command: display, Display: display, Evidence: evidence, ActionEvidence: evidence}, nil
}

// writePlannedInput は、計画したコマンドかキーを、確かめたときの世代のプロセスへ書く。
func (h TerminalHandlers) writePlannedInput(ctx context.Context, plan terminalCommandPlan, target terminal.CommandTarget) error {
	if plan.keys != nil {
		return h.Registry.WriteKeys(ctx, target, plan.keys)
	}
	return h.Registry.WriteCommandInput(ctx, target, plan.command.Command, plan.submit)
}
