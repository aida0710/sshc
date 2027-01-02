package application

import (
	"errors"
	"slices"
	"strings"

	"sshc/internal/config"
)

var (
	// ErrUnincludedFileNotFound は、Includeされていないファイル（UnincludedFiles）に無いパスを Include に足すことを断る。
	// 画面が一覧を読んだあとに、足されたか、名前を変えられたか、消されている。
	ErrUnincludedFileNotFound = errors.New("no unincluded configuration file at that path")
	// ErrIncludePathNotLiteral は、Include の引数に書くと、その文字のままには読まれないパスを断る。行を足しても、
	// そのファイルは読まれないか、ほかのファイルも読まれる。
	ErrIncludePathNotLiteral = errors.New("an Include would not read that path literally")
	// ErrIncludePathInConnections は、connections/ の中のファイルを断る。そこは生成領域の Include が読む場所で、生成領域の外にも
	// 読む Include があると、次のグループの保存が RegionIncludeExistsError で断られる。
	ErrIncludePathInConnections = errors.New("the generated group region reads the files under connections")
)

// nonLiteralIncludeCharacters は、OpenSSH が Include の引数で、ワイルドカード、エスケープ、トークン（%h）、環境変数（${HOME}）
// として読む文字である。
const nonLiteralIncludeCharacters = `*?[\%$`

// planIncludeAdd は、request.Path の設定ファイルを読む Include を ~/.ssh/config に足す。足すものは Include の行だけで、
// ~/.ssh/config の中身は画面からは受け取らず、ディスクにあるものを使う。
func (s *Service) planIncludeAdd(graph *config.Graph, request EditRequest) (planned, error) {
	if err := s.checkIncludeAddPath(request.Path); err != nil {
		return planned{}, err
	}
	includedFile, err := s.FileContents(request.Path)
	if err != nil {
		return planned{}, err
	}
	// 保存で検査するのは書き換える ~/.ssh/config だけなので、追加するファイルはここで検査する。
	if err := checkConfigurationSyntax(request.Path, []byte(includedFile.Contents), nil); err != nil {
		return planned{}, err
	}
	entryContents, _, err := s.readConfigurationFile(s.entryPath)
	if err != nil {
		return planned{}, err
	}
	entryFile := config.Parse(entryContents)
	if err := insertInclude(entryFile, request.Path); err != nil {
		return planned{}, err
	}
	prepared, err := s.planFileEdit(graph, EditRequest{
		Kind: EditFileRaw, Path: entryFileName, Base: string(entryContents), Raw: string(entryFile.Render()),
	})
	if err != nil {
		return planned{}, err
	}
	prepared.operation = "config." + string(EditIncludeAdd)
	prepared.preview.Operation = prepared.operation
	// 足したファイルは ~/.ssh/config の Host より先に読まれるので、同じ接続名があると最終的な値が変わる。
	prepared.previewAliases = appendUnrenamed(nil, declaredAliases(config.Parse([]byte(includedFile.Contents)).Lines)...)
	return prepared, nil
}

// checkIncludeAddPath は、Includeされていないファイルのうち、Include にパスを書けば読まれるものだけを通す。
func (s *Service) checkIncludeAddPath(path string) error {
	unincluded, err := s.UnincludedFiles()
	if err != nil {
		return err
	}
	if !slices.Contains(unincluded, path) {
		return ErrUnincludedFileNotFound
	}
	if strings.HasPrefix(path, ConnectionsDirectory+"/") {
		return ErrIncludePathInConnections
	}
	// 先頭の ~ は、ホームフォルダとして読まれる。
	if strings.ContainsAny(path, nonLiteralIncludeCharacters) || strings.HasPrefix(path, "~") {
		return ErrIncludePathNotLiteral
	}
	return nil
}

// insertInclude は、path を読む Include の行を、~/.ssh/config の file の includePosition に入れる。
func insertInclude(file *config.File, path string) error {
	position, err := includePosition(file)
	if err != nil {
		return err
	}
	include, err := buildLine("", "Include", []string{path}, dominantEnding(file))
	if err != nil {
		return err
	}
	insertLine(file, position, include)
	return nil
}

// includePosition は、足す Include の位置である。ブロックの中の Include は、そのブロックが match する接続でしか読まれないので、
// 最初の Host・Match より上に置く。OpenSSH は最初に読んだ値を使うので、前からある Include と生成領域が決める値を変えないよう、
// それらの下に置く。
func includePosition(file *config.File) (int, error) {
	_, regionEnd, found, err := FindRegion(file)
	if err != nil {
		return 0, err
	}
	position := regionPosition(file)
	// 生成領域の終わりのマーカーもコメント行なので、すぐ下にブロックがあると、regionPosition はマーカーの上を返す。そこに
	// 置くと、次にグループを保存したときに、生成領域と一緒に置き換えられて消える。
	if found && regionEnd < firstBlockHeader(file) {
		position = max(position, regionEnd+1)
	}
	// 前からある Include とブロックのあいだに空行があれば、空行を越えて、Include の並びの続きに置く。
	for position > 0 && file.Lines[position-1].Kind == config.LineBlank {
		position--
	}
	return position, nil
}
