package config

import (
	"errors"
	"io/fs"
	"path/filepath"
	"slices"
	"sort"

	"sshc/internal/platform/nativepath"
)

// Severity は、表示のために診断を順位付けする。エンジンが診断を黙った修復に
// 変えることは決してない。
type Severity uint8

const (
	SeverityInfo Severity = iota
	SeverityWarning
	SeverityError
)

// 診断コードは、UI が自前の文言に対応付ける安定した識別子。
const (
	DiagnosticIncludeNoMatch    = "include_no_match"
	DiagnosticIncludeUnreadable = "include_unreadable"
	// DiagnosticIncludePermissionDenied は、Include したファイルを開く権限が無いことを表す。ほかの理由で読めないときと
	// 違い、OpenSSH はこの1つで設定全体を読まずに止まる。
	DiagnosticIncludePermissionDenied = "include_permission_denied"
	DiagnosticIncludeCycle            = "include_cycle"
	DiagnosticIncludeDuplicate        = "include_duplicate"
	DiagnosticIncludeConditional      = "include_conditional"
	DiagnosticIncludeOutsideRoot      = "include_outside_root"
	DiagnosticIncludeDepthExceeded    = "include_depth_exceeded"
	DiagnosticIncludeUnsupported      = "include_unsupported_expansion"
	// DiagnosticIncludeVariableUnset は、Include の ${NAME} の環境変数に値が無いことを表す。Detail は ${NAME}
	// である。OpenSSH は、この引数のファイルだけを読まずに続ける。
	DiagnosticIncludeVariableUnset = "include_variable_unset"
	DiagnosticIncludeEmpty         = "include_without_argument"
	DiagnosticUnstructuredLine     = "unstructured_line"
	// DiagnosticUnknownDirective は、OpenSSH が知らないキーワードの行である。Detail は
	// そのキーワード。OpenSSH はこの1行で設定全体を読まずに止まる。
	DiagnosticUnknownDirective = "unknown_directive"
	// DiagnosticUnclosedQuote は、引用符が閉じていない行である。Detail はその行のキーワード。値はシークレットを含みうる
	// ので入れない。OpenSSH はこの1行で設定全体を読まずに止まる。
	DiagnosticUnclosedQuote = "unclosed_quote"
	// DiagnosticDirectiveWithoutArgument は、キーワードだけで値の無い行である。Detail はそのキーワード。OpenSSH はこの
	// 1行で設定全体を読まずに止まる。
	DiagnosticDirectiveWithoutArgument = "directive_without_argument"
	// DiagnosticInvalidValue は、OpenSSH が値を読めない行である（checkedValueForms のキーワードだけを確かめる）。Detail は
	// そのキーワード。OpenSSH はこの1行で設定全体を読まずに止まる。
	DiagnosticInvalidValue = "invalid_value"
)

// ErrPathNotAbsolute は、絶対パスでないパスからグラフの走査を始めるよう求められた
// ときに返る。
var ErrPathNotAbsolute = errors.New("configuration path must be absolute")

// Diagnostic は、ユーザーが判断すべき事柄を記述する。Line は 1 始まりで、ファイル
// 全体に関する診断のときは 0 になる。
type Diagnostic struct {
	Severity Severity
	Code     string
	Path     string
	Line     int
	Detail   string
}

// Edge は、Include の引数ひとつと、それが解決した先のファイル群。
type Edge struct {
	FromPath  string
	Line      int
	Pattern   string
	Expanded  string
	Matches   []string
	Condition string
}

// Node は、グラフ内の設定ファイルひとつ。
type Node struct {
	Path     string
	Editable bool
	Missing  bool
	File     *File
	Includes []Edge
	Loads    int
	// GroupsFile は、このファイルが Resolver.GroupsFile の指す groups file であることを
	// 示す。
	GroupsFile bool
}

// Graph は、ひとつのエントリファイルから到達できる Include 構造。
//
// ルート以下のノードは Root と同じ形式のパスをキーにする。同じファイルを異なる
// パス表記で指定した Include は一つのノードに統合する。ルート外のノードは Include
// に記述されたパスを保つ。
type Graph struct {
	Root        string
	Order       []string
	Nodes       map[string]*Node
	Diagnostics []Diagnostic
	// identities は、同じファイルの別の表記を最初の節点へ結び直す。Windows の
	// 大小文字違いは同じファイルなので、これが無いと同じ内容が二度読み込まれ、
	// 循環はいつまでも見つからない。
	identities map[string]*Node
	// ignoreUnknown は、読み込み順でここまでに読んだ IgnoreUnknown である。
	ignoreUnknown ignoreUnknownState
}

// Resolve は、エントリファイルとそれが include するすべてのファイルを読む。
// Resolve がエラーを返すのは、リクエスト自体が不正なときだけである。読めない
// ファイル、循環、非対応のパターンは診断として報告されるので、UI は失敗する
// 代わりに実際の構造を表示できる。
func (r Resolver) Resolve(rootPath string) (*Graph, error) {
	if !nativepath.Supported(rootPath) {
		return nil, ErrPathNotAbsolute
	}
	graph := &Graph{
		Root:       filepath.Clean(rootPath),
		Nodes:      make(map[string]*Node),
		identities: make(map[string]*Node),
	}
	r.walk(graph, graph.Root, inclusion{unconditional: true})
	r.markGroupsFile(graph)
	return graph, nil
}

// markGroupsFile は、Resolver.GroupsFile の指すファイルが読まれていれば、その Node に
// 印を付ける。同じファイルを別の表記で読んだ Include も同じ Node に結び直されているので、
// 表記ではなく identity で引く。
func (r Resolver) markGroupsFile(graph *Graph) {
	if r.GroupsFile == nil {
		return
	}
	path := r.GroupsFile()
	if path == "" {
		return
	}
	if node := graph.identities[nativepath.Identity(r.canonical(path))]; node != nil {
		node.GroupsFile = true
	}
}

func (g *Graph) diagnose(severity Severity, code, filePath string, line int, detail string) {
	g.Diagnostics = append(g.Diagnostics, Diagnostic{
		Severity: severity,
		Code:     code,
		Path:     filePath,
		Line:     line,
		Detail:   detail,
	})
}

func (r Resolver) insideRoot(candidate string) bool {
	return nativepath.Contains(r.Root, candidate)
}

// canonical は、ルートより下のパスをルート自身の表記に揃える。
//
// これが無いと、層によって同じファイルが別の名前になる。Windows で
// `C:/USERS/A/.ssh/conf.d/x.conf` を include すると、その節点の鍵は打たれた
// 表記のまま残る。application 層はルートから組み立てた表記で引くので、一覧に
// 出て編集可能と表示されたホストが、開こうとした瞬間に見つからないと言われる。
//
// ルートの外はそのまま返す。よそのファイルの表記をこちらで決める理由が無い。
func (r Resolver) canonical(candidate string) string {
	cleaned := filepath.Clean(candidate)
	relative, inside := nativepath.Relative(r.Root, cleaned)
	if !inside {
		return cleaned
	}
	return filepath.Join(r.Root, relative)
}

// inclusion は、ファイルをどの Include から読んだかである。入口のファイルでは零値に
// unconditional だけを立てる。
type inclusion struct {
	// chain は、取り込み元をたどったファイルの identity の並びで、循環を見つける。
	chain []string
	depth int
	// unconditional は、取り込んだ Include 行がどの接続先でも読まれる位置にあったか。
	unconditional bool
}

func (r Resolver) walk(graph *Graph, filePath string, from inclusion) {
	node := &Node{Path: filePath, Editable: r.insideRoot(filePath), Loads: 1}
	graph.Nodes[filePath] = node
	graph.identities[nativepath.Identity(filePath)] = node
	graph.Order = append(graph.Order, filePath)

	contents, err := r.Loader.ReadFile(filePath)
	if err != nil {
		node.Missing = errors.Is(err, fs.ErrNotExist)
		// ssh は、無い ~/.ssh/config を空のファイルとして読む。入れたばかりのマシンには
		// まだ無いのがふつうで、問題として知らせることではない（作る操作は画面にある）。
		if node.Missing && from.depth == 0 {
			return
		}
		graph.diagnose(SeverityError, unreadableFileCode(err, from), filePath, 0, err.Error())
		return
	}
	node.File = Parse(contents)

	currentChain := make([]string, 0, len(from.chain)+1)
	currentChain = append(currentChain, from.chain...)
	currentChain = append(currentChain, nativepath.Identity(filePath))

	generatedStart, generatedEnd, generated := r.generatedLines(node.File)
	unconditional := unconditionalLines(node.File, from.unconditional)

	for lineIndex, line := range node.File.Lines {
		lineNumber := lineIndex + 1
		if code, keyword := syntaxErrorOf(line); code != "" {
			graph.diagnose(SeverityWarning, code, filePath, lineNumber, keyword)
			continue
		}
		if line.Kind == LineUnstructured {
			graph.diagnose(SeverityInfo, DiagnosticUnstructuredLine, filePath, lineNumber, "line is preserved verbatim and can only be edited as raw text")
			continue
		}
		if line.Kind == LineDirective {
			graph.checkKeyword(filePath, lineNumber, line, unconditional[lineIndex])
			if code := r.valueErrorOf(line); code != "" {
				graph.diagnose(SeverityWarning, code, filePath, lineNumber, line.Keyword)
			}
		}
		if line.Kind != LineDirective || !EqualKeyword(line.Keyword, "Include") {
			continue
		}

		// Host / Match の中の Include は OpenSSH の正しい書き方であり、
		// internal/effective も取り込み元の一致状態を引き継いで読む。値の説明は
		// 欠けないので、条件付きであることだけを知らせる。
		condition := node.File.Condition(node.File.BlockAt(lineIndex))
		if condition != "" {
			graph.diagnose(SeverityInfo, DiagnosticIncludeConditional, filePath, lineNumber, condition)
		}
		// コメントだけの Include は、OpenSSH も何も読まずに続けるので、知らせない。
		if len(line.Arguments) == 0 {
			graph.diagnose(SeverityWarning, DiagnosticIncludeEmpty, filePath, lineNumber, "")
			continue
		}

		for _, value := range line.Values() {
			if value == "" {
				graph.diagnose(SeverityWarning, DiagnosticIncludeEmpty, filePath, lineNumber, "")
				continue
			}
			edge := Edge{FromPath: filePath, Line: lineNumber, Pattern: value, Condition: condition}
			expanded, expandErr := r.expandPattern(value)
			if expandErr != nil {
				code, detail := unexpandedInclude(value, expandErr)
				graph.diagnose(SeverityWarning, code, filePath, lineNumber, detail)
				node.Includes = append(node.Includes, edge)
				continue
			}
			edge.Expanded = expanded

			matches, globErr := r.Loader.Glob(filepathPattern(expanded))
			if globErr != nil {
				graph.diagnose(SeverityWarning, DiagnosticIncludeUnreadable, filePath, lineNumber, globErr.Error())
				node.Includes = append(node.Includes, edge)
				continue
			}
			matches = slices.DeleteFunc(matches, func(match string) bool { return hiddenFromWildcard(expanded, match) })
			// 表記を揃えるのは、辺に載せる前である。節点の鍵だけを揃えて辺に
			// 生の表記を残すと、同じファイルが二つの名前で現れる。その場合、辺をたどる
			// ディレクティブ走査、実効設定、スナップショット、Include 行の書き換えが
			// その節点を見つけられなくなる。
			for matchIndex, match := range matches {
				matches[matchIndex] = r.canonical(match)
			}
			sort.Strings(matches)
			// 生成領域の内側では診断を出さない。その行を書いたのはこのアプリケーション自身で、
			// 宣言されたグループがまだ空であることは正常な状態である。外側はユーザーが
			// 書いた行なので、何にも一致しないのは打ち間違いかもしれない。
			insideGenerated := generated && lineIndex > generatedStart && lineIndex < generatedEnd
			if len(matches) == 0 && !insideGenerated {
				graph.diagnose(SeverityWarning, DiagnosticIncludeNoMatch, filePath, lineNumber, expanded)
			}
			edge.Matches = matches
			node.Includes = append(node.Includes, edge)

			for _, match := range matches {
				if !r.insideRoot(match) {
					graph.diagnose(SeverityInfo, DiagnosticIncludeOutsideRoot, filePath, lineNumber, match)
				}
				identity := nativepath.Identity(match)
				if slices.Contains(currentChain, identity) {
					graph.diagnose(SeverityError, DiagnosticIncludeCycle, filePath, lineNumber, match)
					continue
				}
				if existing, seen := graph.identities[identity]; seen {
					existing.Loads++
					graph.diagnose(SeverityWarning, DiagnosticIncludeDuplicate, filePath, lineNumber, match)
					continue
				}
				if from.depth+1 > r.maxDepth() {
					graph.diagnose(SeverityError, DiagnosticIncludeDepthExceeded, filePath, lineNumber, match)
					continue
				}
				r.walk(graph, match, inclusion{chain: currentChain, depth: from.depth + 1, unconditional: unconditional[lineIndex]})
			}
		}
	}
}

// unreadableFileCode は、from から読もうとしたファイルを読めなかった理由の診断コードを返す。入口のファイルは、開く権限が
// 無くても OpenSSH は止まらない。
func unreadableFileCode(err error, from inclusion) string {
	if from.depth > 0 && errors.Is(err, fs.ErrPermission) {
		return DiagnosticIncludePermissionDenied
	}
	return DiagnosticIncludeUnreadable
}

// unexpandedInclude は、Include の引数を展開できなかった理由の診断コードと、その Detail を返す。
func unexpandedInclude(argument string, err error) (code, detail string) {
	var unset *UnsetVariableError
	if errors.As(err, &unset) {
		return DiagnosticIncludeVariableUnset, unset.Reference
	}
	return DiagnosticIncludeUnsupported, argument
}
