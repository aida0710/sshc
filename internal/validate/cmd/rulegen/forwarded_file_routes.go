package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"sshc/internal/httpserver"
)

func writeForwardedFileRoutes(directory string) error {
	return os.WriteFile(filepath.Join(directory, "forwardedFileRoutes.generated.ts"), []byte(forwardedFileRouteConstants()), 0o644)
}

func forwardedFileRouteConstants() string {
	var out strings.Builder
	out.WriteString(`// 生成物である。手で編集しない。
//
// 出どころは internal/httpserver/remote_engine_forwards.go で、配っているのは cmd/rulegen である。
// 変えるならあちらを変えて make generate を走らせること。

// リモートセッションの操作のうち、ファイルの中身を運ぶもの。path は /api/v1/engines/<実行先の ID> のあとの、ルートの型である。
export const forwardedFileRoutes = [
`)
	for _, operation := range httpserver.ForwardedFileOperations() {
		fmt.Fprintf(&out, "  { method: %q, path: %q },\n", operation.Method, operation.Path)
	}
	out.WriteString("] as const;\n")
	return out.String()
}
