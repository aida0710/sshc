package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"sshc/internal/terminal"
)

func writeTerminalIdentities(directory string) error {
	return os.WriteFile(filepath.Join(directory, "terminalIdentity.generated.ts"), []byte(terminalIdentityConstants()), 0o644)
}

func terminalIdentityConstants() string {
	var out strings.Builder
	out.WriteString(`// 生成物である。手で編集しない。
//
// 出どころは internal/terminal/identity.go で、配っているのは cmd/rulegen である。
// 変えるならあちらを変えて make generate を走らせること。

// 中のプログラムに伝えるターミナルの名前ごとの、名前とバージョンの問い合わせ（XTVERSION）への返事。
export const terminalVersionReplies = {
`)
	for _, identity := range terminal.Identities {
		fmt.Fprintf(&out, "  %s: %q,\n", identity.ID, identity.VersionReply)
	}
	out.WriteString("} as const;\n")
	return out.String()
}
