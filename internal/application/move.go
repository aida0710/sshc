package application

import (
	"errors"
	"slices"

	"sshc/internal/config"
	"sshc/internal/effective"
)

var (
	ErrDuplicateDestinationAlias = errors.New("the destination file already declares this alias")
	ErrSameFileMove              = errors.New("source and destination are the same file")
	ErrAliasAlreadyDeclared      = errors.New("another block in the configuration already declares this alias")
)

// blockExtent は、ブロックに属する行の範囲 [start, end) である。見出しのすぐ上に付くコメントを含み、次の見出しに付く
// コメント（最後のブロックでは、ファイルの末尾に続くコメント）と、生成領域の行は含まない。
func blockExtent(file *config.File, block config.Block) (start, end int) {
	return ClampToRegion(file, file.CommentRun(block.Header), file.CommentRun(block.End))
}

// commentStart は、行番号 header の見出しに付くコメントの最初の行である。コメントが無ければ header を返す。生成領域のすぐ下の
// 見出しでは、領域の終わりの行もコメントの形をしているが、見出しに付くコメントには含めない。
func commentStart(file *config.File, header int) int {
	start, _ := ClampToRegion(file, file.CommentRun(header), header)
	return start
}

// ExtractHostBlock は alias を宣言するブロックを取り除き、その行を返す。
func ExtractHostBlock(file *config.File, alias string) ([]config.Line, error) {
	block, ok := FindHostBlock(file, alias)
	if !ok {
		return nil, ErrHostNotFound
	}
	start, end := blockExtent(file, block)
	extracted := make([]config.Line, 0, end-start)
	extracted = append(extracted, file.Lines[start:end]...)

	remaining := make([]config.Line, 0, len(file.Lines)-len(extracted))
	remaining = append(remaining, file.Lines[:start]...)
	remaining = append(remaining, file.Lines[end:]...)
	file.Lines = remaining
	return extracted, nil
}

// AppendHostBlock は、ブロックの行 lines を file の末尾に、前のブロックと空行で区切って足す。
func AppendHostBlock(file *config.File, lines []config.Line) {
	if len(lines) == 0 {
		return
	}
	if len(file.Lines) > 0 {
		ending := dominantEnding(file)
		last := &file.Lines[len(file.Lines)-1]
		if last.Ending == "" {
			last.Ending = ending
		}
		if last.Kind != config.LineBlank {
			file.Lines = append(file.Lines, config.Line{Kind: config.LineBlank, Ending: ending})
		}
	}
	file.Lines = append(file.Lines, lines...)
}

// insertHostBlock は、ブロックの行 lines を file の位置 position に、前後のブロックと空行で区切って入れる。
func insertHostBlock(file *config.File, position int, lines []config.Line) {
	updated := &config.File{Lines: slices.Clone(file.Lines[:position])}
	AppendHostBlock(updated, lines)
	AppendHostBlock(updated, file.Lines[position:])
	file.Lines = updated.Lines
}

// insertConnectionBlock は、接続先のブロックの行 lines を file に入れる。OpenSSH は最初に読んだ値を使うので、
// `Host *` のように同じ接続先に効くブロックの下に入れると、そちらの値が優先され、接続先に指定した値が効かない。
// そのようなブロックがあれば最初のもののすぐ上に、無ければファイルの末尾に入れる。
func insertConnectionBlock(file *config.File, lines []config.Line) {
	aliases := declaredAliases(lines)
	position := len(file.Lines)
	for _, block := range file.Blocks() {
		if mayApplyToAny(block, aliases) {
			position, _ = blockExtent(file, block)
			break
		}
	}
	insertHostBlock(file, position, lines)
}

// mayApplyToAny は、block が aliases のどれかに効くことがあるかを返す。Match の条件は接続するまで決まらないものが
// あるので、効くことがあるとみなす。
func mayApplyToAny(block config.Block, aliases []string) bool {
	switch block.Kind {
	case config.BlockMatch:
		return true
	case config.BlockHost:
		return slices.ContainsFunc(aliases, func(alias string) bool { return effective.HostBlockApplies(block, alias) })
	default:
		return false
	}
}

// DuplicateHostBlock は、接続に付随するコメントを含めて元のブロックのすぐ下へ複製し、複製側の concrete alias だけを
// 置き換える。すぐ下に置くのは、`Host *` などのほかのブロックとの前後を元と同じにして、最終的な値を元とそろえる
// ためである。呼び出し側は Include graph 全体で newAlias が未使用であることを確認してから呼ぶ。
func DuplicateHostBlock(file *config.File, alias, newAlias string) error {
	original, ok := FindHostBlock(file, alias)
	if !ok {
		return ErrHostNotFound
	}
	start, end := blockExtent(file, original)
	duplicate := &config.File{Lines: slices.Clone(file.Lines[start:end])}
	block, ok := FindHostBlock(duplicate, alias)
	if !ok {
		return ErrHostNotFound
	}
	if err := RenameHostAlias(duplicate, block, alias, newAlias); err != nil {
		return err
	}
	// 生成領域が元のブロックの中にあるときは、領域の下に入れる。領域の上に入れると、その Include が複製のブロックに
	// 入り、複製した接続先でしか読まれなくなる。
	position, _ := ClampToRegion(file, file.CommentRun(original.End), len(file.Lines))
	insertHostBlock(file, position, duplicate.Lines)
	return nil
}

// MoveHostBlock は 1 個のホストブロックを source から destination へ移動する。
func MoveHostBlock(source, destination *config.File, alias string) ([]config.Line, error) {
	if _, exists := FindHostBlock(destination, alias); exists {
		return nil, ErrDuplicateDestinationAlias
	}
	extracted, err := ExtractHostBlock(source, alias)
	if err != nil {
		return nil, err
	}
	insertConnectionBlock(destination, extracted)
	return extracted, nil
}

// declaredAliases は、行の中の Host ブロックが宣言する具体的な alias を、重ねずに列挙する。
// ワイルドカードと否定のパターンは接続先の名前ではないので含めない。
func declaredAliases(lines []config.Line) []string {
	block := &config.File{Lines: lines}
	var aliases []string
	for _, candidate := range block.Blocks() {
		if candidate.Kind != config.BlockHost {
			continue
		}
		for _, alias := range concreteAliases(candidate.Patterns) {
			if !slices.Contains(aliases, alias) {
				aliases = append(aliases, alias)
			}
		}
	}
	return aliases
}
