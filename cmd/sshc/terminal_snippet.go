package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"

	"sshc/internal/api"
	"sshc/internal/snippets"
)

var (
	errSnippetNotFound  = errors.New("snippet was not found")
	errSnippetAmbiguous = errors.New("snippet name is shared by more than one snippet")
	// errSnippetSecretVariable は、値を引数で受け取ると、ほかのユーザーも見られるプロセスの一覧に残るので断る。
	errSnippetSecretVariable = errors.New("snippet has a secret variable")
)

// terminalSnippetRequest は、send --snippet で送るスニペットと、変数の値である。
type terminalSnippetRequest struct {
	// Selector は、スニペットの ID か名前である。
	Selector string
	Inputs   map[string]string
}

// readSnippetInputs は、send --snippet に続く「変数=値」を読む。
func readSnippetInputs(assignments []string) (map[string]string, error) {
	inputs := make(map[string]string, len(assignments))
	for _, assignment := range assignments {
		name, value, found := strings.Cut(assignment, "=")
		if !found || name == "" {
			return nil, fmt.Errorf("terminal send --snippet takes variables as <name>=<value>, not %q", assignment)
		}
		if _, repeated := inputs[name]; repeated {
			return nil, fmt.Errorf("terminal send accepts the variable %s only once", name)
		}
		inputs[name] = value
	}
	return inputs, nil
}

// savedSnippets は、保存したスニペットの一覧である。
type savedSnippets struct {
	Snippets []snippets.Snippet `json:"snippets"`
}

func (saved savedSnippets) writeHuman(stdout io.Writer) {
	for _, snippet := range saved.Snippets {
		names := make([]string, len(snippet.Variables))
		for index, variable := range snippet.Variables {
			names[index] = variable.Name
		}
		fmt.Fprintf(stdout, "%s  %s  %s\n", snippet.ID, safeTerminalCell(snippet.Name), safeTerminalCell(dash(strings.Join(names, " "))))
	}
}

func listSavedSnippets(ctx context.Context, engine *engineAPI) (savedSnippets, error) {
	var library struct {
		savedSnippets
		Startup []snippets.StartupAssignment `json:"startup"`
	}
	err := engine.getJSON(ctx, "/api/v1/snippets", &library)
	return library.savedSnippets, err
}

// findSnippet は、ID が同じスニペット、名前が同じスニペットの順に探す。
func (saved savedSnippets) findSnippet(selector string) (snippets.Snippet, error) {
	var named []snippets.Snippet
	for _, snippet := range saved.Snippets {
		if snippet.ID == selector {
			return snippet, nil
		}
		if snippet.Name == selector {
			named = append(named, snippet)
		}
	}
	switch len(named) {
	case 0:
		return snippets.Snippet{}, errSnippetNotFound
	case 1:
		return named[0], nil
	default:
		return snippets.Snippet{}, errSnippetAmbiguous
	}
}

func sendTerminalSnippet(
	ctx context.Context, engine *engineAPI, session api.TerminalSession, called terminalInvocation,
) (api.TerminalCommandResult, error) {
	saved, err := listSavedSnippets(ctx, engine)
	if err != nil {
		return api.TerminalCommandResult{}, err
	}
	snippet, err := saved.findSnippet(called.Snippet.Selector)
	if err != nil {
		return api.TerminalCommandResult{}, err
	}
	if slices.ContainsFunc(snippet.Variables, func(variable snippets.Variable) bool {
		_, given := called.Snippet.Inputs[variable.Name]
		return variable.Type == snippets.VariableSecret && (given || variable.Required)
	}) {
		return api.TerminalCommandResult{}, errSnippetSecretVariable
	}
	return sendTerminalInput(ctx, engine, session, terminalInput{
		snippetID: &snippet.ID, inputs: called.Snippet.Inputs, submit: &called.Submit,
	})
}

// snippetVariableRefusal は、engine が変数の値を断ったときに、どの変数がなぜ使用できないかを返す。変数の値が理由で
// なければ空を返す。
func snippetVariableRefusal(err error) string {
	var problem engineProblem
	if !errors.As(err, &problem) {
		return ""
	}
	variable, isVariable := strings.CutPrefix(problem.Field, snippets.InputFieldPrefix)
	if !isVariable {
		return ""
	}
	name := safeTerminalCell(variable)
	switch snippets.RefusalReason(problem.Reason) {
	case snippets.ReasonVariableMissing:
		return fmt.Sprintf("that snippet needs a value for %s; add %s=<value>", name, name)
	case snippets.ReasonVariableUnknown:
		return fmt.Sprintf("that snippet has no variable %s; see sshc terminal snippets", name)
	case snippets.ReasonVariableNotInteger:
		return fmt.Sprintf("the variable %s takes a whole number", name)
	case snippets.ReasonVariableOutOfRange:
		return fmt.Sprintf("the number for the variable %s is out of range", name)
	case snippets.ReasonVariableNotBoolean:
		return fmt.Sprintf("the variable %s takes true or false", name)
	case snippets.ReasonVariableTooLong:
		return fmt.Sprintf("the value for the variable %s is too long; the limit is %d bytes", name, problem.Limit)
	default:
		return ""
	}
}
