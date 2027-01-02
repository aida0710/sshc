package snippets

import (
	"errors"
	"fmt"
)

// RefusalReason は、スニペットか変数の値を受け取れない理由を表す、決まった語である。画面の文は
// web/src/snippets/snippetRefusal.ts にある。
type RefusalReason string

const (
	ReasonDescriptionTooLong   RefusalReason = "description_too_long"
	ReasonCommandTooLong       RefusalReason = "command_too_long"
	ReasonPlaceholderMalformed RefusalReason = "placeholder_malformed"
	ReasonTooManyVariables     RefusalReason = "too_many_variables"
	// ReasonExpansionTooLong は、変数に値を入れたあとのコマンドが長すぎることを表す。
	ReasonExpansionTooLong   RefusalReason = "expansion_too_long"
	ReasonVariableUnknown    RefusalReason = "variable_unknown"
	ReasonVariableMissing    RefusalReason = "variable_missing"
	ReasonVariableTooLong    RefusalReason = "variable_too_long"
	ReasonVariableNotInteger RefusalReason = "variable_not_integer"
	ReasonVariableOutOfRange RefusalReason = "variable_out_of_range"
	ReasonVariableNotBoolean RefusalReason = "variable_not_boolean"
	// ReasonNameBidirectionalControl は、新しく付けた名前か、変えたあとの名前に、双方向制御文字があることを表す。
	ReasonNameBidirectionalControl RefusalReason = "name_bidirectional_control"
)

// InputFieldPrefix は、断った変数を Problem の field で示すときの頭で、後ろに変数の名前が続く。要求の JSON で値を渡す
// inputs のパスである。
const InputFieldPrefix = "inputs."

// Refusal は、スニペットか変数の値を受け取れない理由と、その場所である。
type Refusal struct {
	Reason RefusalReason
	// Variable は、理由が変数の値にあるときの、変数の名前である。
	Variable string
	// StartupAlias は、保存済みの自動実行の割り当てに残る値が理由のときの、割り当てた接続先である。
	StartupAlias string
	// Limit は、長さや数が上限を超えたときの上限である。
	Limit int
	// kind は、errors.Is で見分けるための、このパッケージの誤り（ErrInvalidVariable など）である。
	kind error
}

func (r *Refusal) Error() string {
	if r.Variable == "" {
		return fmt.Sprintf("%v: %s", r.kind, r.Reason)
	}
	return fmt.Sprintf("%v: %s: %s", r.kind, r.Variable, r.Reason)
}

func (r *Refusal) Unwrap() error { return r.kind }

// UnresolvedTarget は、接続先の設定を解決できず、スニペットの行き先を決められないことを表す。
type UnresolvedTarget struct {
	// Alias は、解決できなかった接続先である。複数の接続先での実行で、どれが理由かを言うために持つ。
	Alias string
	// cause は、解決の失敗である。ユーザーが書いた ProxyCommand などが文に入りうるので、画面へは返さない。
	cause error
}

func (e *UnresolvedTarget) Error() string { return e.Alias + ": " + e.cause.Error() }

func (e *UnresolvedTarget) Unwrap() error { return e.cause }

// refusedByStartup は、保存済みの自動実行の割り当てが理由で断ったことが分かるよう、err に割り当てた接続先を足す。
func refusedByStartup(alias string, err error) error {
	var refusal *Refusal
	if !errors.As(err, &refusal) {
		return err
	}
	withAlias := *refusal
	withAlias.StartupAlias = alias
	return &withAlias
}
