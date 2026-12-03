package acceptance_test

import (
	"go/ast"
	"strconv"
	"strings"
)

// importedPackageName は、file が importPath を import するときの名前を返す。import しなければ空を返す。
// 名前を付けない import は、パスの最後の要素を名前とみなす（log/slog なら slog）。
//
// Go のソースを構文だけで読む検査は、型を解かずに「time.Sleep」「slog.Info」を見分ける。import の
// 名前を付け替えた書き方（clock "time" など）でも見逃さないよう、名前はここで引く。
func importedPackageName(file *ast.File, importPath string) string {
	for _, spec := range file.Imports {
		if imported, err := strconv.Unquote(spec.Path.Value); err != nil || imported != importPath {
			continue
		}
		if spec.Name != nil {
			return spec.Name.Name
		}
		return importPath[strings.LastIndex(importPath, "/")+1:]
	}
	return ""
}
