package main

import (
	"context"
	"fmt"
	"io"

	"sshc/internal/api"
)

// shellProfiles は、terminal create shell --profile に書けるシェルの一覧である。
type shellProfiles struct{ api.LocalShellProfileList }

func (listed shellProfiles) writeHuman(stdout io.Writer) {
	for _, profile := range listed.Profiles {
		mark := " "
		if profile.Default {
			mark = "*"
		}
		fmt.Fprintf(stdout, "%s %s  %s  %s\n", mark, safeTerminalCell(profile.Id),
			safeTerminalCell(profile.Label), safeTerminalCell(profile.Path))
	}
}

func listShellProfiles(ctx context.Context, engine *engineAPI) (shellProfiles, error) {
	var listed api.LocalShellProfileList
	err := engine.getJSON(ctx, "/api/v1/terminal/shell-profiles", &listed)
	return shellProfiles{listed}, err
}
