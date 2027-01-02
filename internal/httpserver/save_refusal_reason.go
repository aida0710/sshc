package httpserver

import (
	"errors"

	"sshc/internal/application"
)

// saveRefusalReasons は、invalid_edit・invalid_request・path_not_editable のうち、ユーザーが入力を直せば通るものの理由である。
// code だけでは、どこを直せばよいかを画面が言えない。画面の文は web/src/ui/saveProblemMessage.ts にある。
var saveRefusalReasons = []struct {
	err    error
	reason string
}{
	{application.ErrUnquotableValue, "value_unquotable"},
	{application.ErrStructuralKeyword, "keyword_structural"},
	{application.ErrEmptyKeyword, "keyword_invalid"},
	{application.ErrInvalidKeyword, "keyword_invalid"},
	{application.ErrInvalidAlias, "alias_invalid"},
	{application.ErrReservedAlias, "alias_reserved"},
	{application.ErrRawBlockHeader, "block_header"},
	{application.ErrRawBlockStructure, "block_structure"},
	{application.ErrInvalidGroupName, "group_name_invalid"},
	{application.ErrGroupSelfNesting, "group_self_nesting"},
	{application.ErrNotConfigurationFile, "path_not_configuration"},
	{application.ErrNotDirectory, "path_parent_not_directory"},
	{errInvalidPath, "path_invalid"},
}

// saveRefusalReason は、err の理由を返す。入力では直せない断り方は空である。
func saveRefusalReason(err error) string {
	for _, entry := range saveRefusalReasons {
		if errors.Is(err, entry.err) {
			return entry.reason
		}
	}
	return ""
}
