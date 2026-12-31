package application

import (
	"path/filepath"
	"sort"

	"sshc/internal/config"
	"sshc/internal/storage"
)

// ungroupedFile は、グループの削除で「グループなし」へ移す、接続先のファイルである。
//
// 「グループなし」の接続先は入口のファイルに書く。connections/ の直下はどの Include も読まないので、ファイルの
// ままそこへ運ぶと、接続先が一覧からも ssh からも消える。
type ungroupedFile struct {
	relative string
	contents []byte
}

// UngroupedAliasCollisionError は、グループの削除で「グループなし」へ移す接続先と同じ名前（Alias）の接続先が、
// すでに入口のファイルにあるか、同じ操作で入口のファイルへ移ることを報告する。
type UngroupedAliasCollisionError struct {
	Alias string
}

func (e *UngroupedAliasCollisionError) Error() string {
	return "a connection named " + e.Alias + " is already outside the groups"
}

// leavesGroupsForEntry は、接続先のファイルがどのグループにも入らなくなり、中身を入口のファイルへ移すものかを
// 報告する。Include が読まないファイルは接続先ではないので、中身を移さずファイルのまま運ぶ。
func leavesGroupsForEntry(relocation groupRelocation) bool {
	_, inGroup := GroupOfPath(relocation.to)
	return !inGroup && isReadGroupFile(relocation.from)
}

// takeIntoEntry は、接続先のファイルを消し、その中身と sshc 固有の設定を入口のファイルへ移す。消すファイルは、
// History から戻せるようにバックアップを取る。
func (g *groupLayout) takeIntoEntry(relative string) error {
	absolute := filepath.Join(g.root, filepath.FromSlash(relative))
	contents, err := g.service.workspace.FileSystem().ReadFile(absolute)
	if err != nil {
		return err
	}
	g.ungrouped = append(g.ungrouped, ungroupedFile{relative: relative, contents: contents})
	g.droppedFiles = append(g.droppedFiles, relative)
	g.prepared.appendEmptiedFileRemoval(emptiedFile{absolute: absolute, relative: relative, previous: contents})
	return g.relocateHostMetadata(groupRelocation{from: relative, to: entryFileName})
}

// sortUngrouped は、入口のファイルへ移す中身を、生成領域の Include が読んでいた順に並べる。OpenSSH は最初に
// 読んだ値を使うので、順が変わると接続先の最終的な値が変わることがある。
func (g *groupLayout) sortUngrouped(order map[string]int) {
	names := make([]string, 0, len(g.renamed))
	for name := range g.renamed {
		names = append(names, name)
	}
	position := make(map[string]int, len(names))
	for index, name := range GroupNameOrder(names, order) {
		position[name] = index
	}
	sort.SliceStable(g.ungrouped, func(first, second int) bool {
		firstGroup, _ := GroupOfPath(g.ungrouped[first].relative)
		secondGroup, _ := GroupOfPath(g.ungrouped[second].relative)
		return position[firstGroup] < position[secondGroup]
	})
}

// rewriteForEntry は、移動する鍵を指す行の書き換えが入口のファイルに載るものなら、stageEntryRegion がまとめて
// 書けるように預かって true を返す。
func (g *groupLayout) rewriteForEntry(change storage.Change) bool {
	changed := filepath.Clean(change.Path)
	if changed == filepath.Clean(g.service.entryPath) {
		g.entryKeyRewrite = &change
		return true
	}
	for index, file := range g.ungrouped {
		if changed == filepath.Join(g.root, filepath.FromSlash(file.relative)) {
			g.ungrouped[index].contents = change.Contents
			return true
		}
	}
	return false
}

// insertUngrouped は、「グループなし」へ移す接続先を入口のファイルに入れる。
func (g *groupLayout) insertUngrouped() error {
	if len(g.ungrouped) == 0 {
		return nil
	}
	arriving := &config.File{}
	for _, ungrouped := range g.ungrouped {
		file := config.Parse(ungrouped.contents)
		for _, block := range file.Blocks() {
			alias := PrimaryAlias(block.Patterns)
			if alias != "" && (declaresConnection(g.entryFile, alias) || declaresConnection(arriving, alias)) {
				return &UngroupedAliasCollisionError{Alias: alias}
			}
		}
		if err := scopeLeadingDirectives(file); err != nil {
			return err
		}
		AppendHostBlock(arriving, file.Lines)
	}

	position := ungroupedPosition(g.entryFile)
	following := &config.File{Lines: append([]config.Line(nil), g.entryFile.Lines[position:]...)}
	if err := scopeLeadingDirectives(following); err != nil {
		return err
	}
	updated := &config.File{Lines: append([]config.Line(nil), g.entryFile.Lines[:position]...)}
	AppendHostBlock(updated, arriving.Lines)
	AppendHostBlock(updated, following.Lines)
	g.entryFile = updated
	return nil
}

// ungroupedPosition は、グループにあった接続先を入れる位置である。グループのファイルは生成領域の Include で
// 読まれ、OpenSSH は最初に読んだ値を使う。接続先が自分で決めた値が、生成領域より下の設定や `Host *` の値に
// 負けないように、最初の Host・Match より上にある Include のうち、最後のもののすぐ下にする。
func ungroupedPosition(file *config.File) int {
	header := firstBlockHeader(file)
	position := file.CommentRun(header)
	for index := header - 1; index >= 0; index-- {
		line := file.Lines[index]
		if line.Kind != config.LineDirective {
			continue
		}
		if config.EqualKeyword(line.Keyword, "Include") {
			break
		}
		position = file.CommentRun(index)
	}
	// 生成領域のすぐ下なら、付随するコメントの範囲に領域の終わりの行が入る。
	position, _ = ClampToRegion(file, position, len(file.Lines))
	return position
}

// scopeLeadingDirectives は、最初の Host・Match より上に設定があるファイルを、`Host *` で始まるようにする。
// ほかのブロックの下に置いても、その設定がすべての接続先に効くままにするためである。
func scopeLeadingDirectives(file *config.File) error {
	header := firstBlockHeader(file)
	for index, line := range file.Lines[:header] {
		if line.Kind != config.LineDirective {
			continue
		}
		everyHost, err := buildLine("", "Host", []string{"*"}, dominantEnding(file))
		if err != nil {
			return err
		}
		insertLine(file, file.CommentRun(index), everyHost)
		return nil
	}
	return nil
}
