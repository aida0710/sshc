package config

import (
	"errors"
	"path/filepath"
	"strings"

	"sshc/internal/platform/nativepath"
)

// DefaultMaxDepth は OpenSSH の MAX_READCONF_DEPTH に対応する。
const DefaultMaxDepth = 16

// ErrUnsupportedExpansion は、その意味がエンジンの持たない情報に依存する Include
// の引数に対して返る。グラフは、どのファイルに一致するかを推測せず、パターンを
// そのまま報告する。
var ErrUnsupportedExpansion = errors.New("include pattern uses an unsupported expansion")

// Loader は、リゾルバに設定ファイルへの読み取り専用アクセスを与える。本番で使う
// 実装はストレージ層が供給し、テストはマップに裏打ちされた偽物を供給する。パスと
// パターンは絶対で、すでに正規化されている。
type Loader interface {
	ReadFile(path string) ([]byte, error)
	Glob(pattern string) ([]string, error)
}

// Resolver は、ユーザー設定ファイルを起点に Include グラフを走査する。
//
// Home は '~' と '%d' に使う絶対的なホームディレクトリ。Root は相対的な Include
// 引数の解決基準となるディレクトリで、OpenSSH はユーザー設定ファイルについて
// これを ~/.ssh と定義しており、このアプリケーションが書き込んでよい唯一の
// ディレクトリでもある。Tokens は、接続先ホストが決まる前に判明しているパーセント
// トークンを保持する。それ以外のトークンは、非対応の展開として報告
// される。
type Resolver struct {
	Loader Loader
	Home   string
	Root   string
	// Normalise は、Home から組み立てたパスを Root の表記と突き合わせる。両者が
	// 異なりうると知っている呼び出し側のためのものだ。ワークスペースはルートを
	// EvalSymlinks で解決し、ホームは与えられたまま保持するので、~/.ssh がリンク
	// 経由で到達される場合は常に "~/.ssh/x" と "<root>/x" が二つの名前を持つ同じ
	// ファイルになる。これがないと、そうした Include はすべてルートの外にあると
	// 報告され、編集が拒否される。
	//
	// 省略可能。nil なら、Home から組み立てたパスを Root の表記と突き合わせない。
	Normalise func(string) string
	Tokens    map[byte]string
	// LookupEnv は環境変数を引く。${NAME}。nil なら、どの変数にも値が無いものとして扱う。
	LookupEnv func(name string) (string, bool)
	// IsServiceName は、name がこのマシンの TCP のサービスの名前（ssh など）かを返す。言い切れないときは真を返す。
	// OpenSSH は Port にこの名前も書けるので、数でない Port を誤りと言えるかは、これで決まる。nil なら言い切らない。
	IsServiceName func(name string) bool
	MaxDepth      int
	// GeneratedRegion は、そのファイルのうち、このアプリケーション自身が書いた
	// Include が並ぶ範囲を、開始と終了のマーカー行の添字で返す。範囲はマーカー行を
	// 含まない（start < index < end の行）。見つからなければ ok が false になる。
	//
	// 何のためにあるかというと、その範囲内の Include が何にも一致しなかったことを
	// 報告しないためである。その行は宣言されたグループごとに 1 本ずつ置かれており、
	// 宣言済みで中身が空のグループは、作った直後と最後の接続を出した後の正常な
	// 状態だ。application 層は同じ事実を group_empty として持っていて、それを注意
	// としては出さないと決めている。engine が同じことを別名で報告すると、application
	// 層の抑止処理が機能しなくなる。
	//
	// 領域の書式を知っているのは application 層なので、ここでは尋ねる。省略可能で、
	// これを持たないリゾルバは、範囲の内外を問わず報告する。
	GeneratedRegion func(*File) (start, end int, ok bool)
	// GroupsFile は、このアプリケーションがグループの共通設定を書くファイル（groups
	// file）の絶対パスを返す。無ければ空を返す。Resolve ごとに一度呼び、そのファイルの
	// Node に GroupsFile の印を付ける。
	//
	// groups file は、ほかのファイルで宣言された接続先へ値を足すために、メンバーの
	// alias を並べた Host 行を置く。OpenSSH から見れば同じ alias の 2 つ目のブロック
	// なので、internal/effective はこの印を見て、alias の宣言として数えない。
	// application 層の接続先の一覧も、印の付いたファイルの Host 行を接続先として返さない。
	//
	// ファイルの場所を知っているのは application 層の metadata なので、Resolve の
	// たびに尋ねる。省略可能で、これを持たないリゾルバはどのファイルにも印を付けない。
	GroupsFile func() string
}

// generatedLines は、報告を控える行番号の集合を返す。file ごとに一度だけ呼ぶ。
func (r Resolver) generatedLines(file *File) (start, end int, ok bool) {
	if r.GeneratedRegion == nil {
		return 0, 0, false
	}
	return r.GeneratedRegion(file)
}

func (r Resolver) maxDepth() int {
	if r.MaxDepth <= 0 {
		return DefaultMaxDepth
	}
	return r.MaxDepth
}

// expandPattern は、Include の引数ひとつを、このファイルシステムの絶対的な
// グロブパターンに変換する。
//
// 引数は、展開が終わるまで設定の構文である。OpenSSH の Include は
// スラッシュで書かれ、'~' と '%' はそこでしか意味を持たない。それらを解いた
// あとで、ちょうど一度だけネイティブなパスへ移す。二度移せば、Windows の
// ボリューム区切りが素の文字に変わる。
func (r Resolver) expandPattern(argument string) (string, error) {
	if argument == "" {
		return "", ErrUnsupportedExpansion
	}
	expanded, err := r.expandTokens(argument)
	if err != nil {
		return "", err
	}
	switch {
	case expanded == "~":
		expanded = r.Home
	// Win32-OpenSSH は、Windows の区切りの ~\ も ~/ と同じくホームにする（2026-10-20 に
	// OpenSSH_for_Windows_9.5p2 の ssh -G で確かめた）。IdentityFile の展開（effective）とそろえる。
	case strings.HasPrefix(expanded, "~/"), strings.HasPrefix(expanded, "~"+string(filepath.Separator)):
		expanded = r.Home + expanded[1:]
	case strings.HasPrefix(expanded, "~"):
		// '~user/...' は、エンジンが行わない passwd データベースの参照を必要とする。
		return "", ErrUnsupportedExpansion
	}

	native := filepath.FromSlash(expanded)
	switch {
	case nativepath.Supported(native):
		// そのまま。ルートの外を指す Include も、表示のためには読む。
	case filepath.IsAbs(native):
		// filepath は絶対と認めるが、この層は扱えない表記。device や拡張名前空間が
		// これにあたる。
		return "", ErrUnsupportedExpansion
	case filepath.VolumeName(native) != "" || strings.HasPrefix(native, string(filepath.Separator)):
		// `C:config` はどのディレクトリからの相対か、`\config` はどのボリュームかを
		// 引数自身が言っていない。推測すれば、たまたま別のファイルが読まれる。
		return "", ErrUnsupportedExpansion
	default:
		native = filepath.Join(r.Root, native)
	}

	cleaned := filepath.Clean(native)
	if r.Normalise != nil {
		cleaned = r.Normalise(cleaned)
	}
	// 組み立てた結果も、受け取った表記と同じ条件を満たさなければならない。
	// 引数の中身は設定ファイルの任意のバイト列なので、NUL を挟むだけで、
	// どのファイルも指しようのないパスができあがる。
	if !nativepath.Supported(cleaned) {
		return "", ErrUnsupportedExpansion
	}
	return cleaned, nil
}

// expandTokens は、argument の % トークンと ${NAME} を、左から 1 回だけ読んで置き換える。環境変数の値の中の
// % や ${ は文字どおりに残る。
func (r Resolver) expandTokens(argument string) (string, error) {
	var builder strings.Builder
	for index := 0; index < len(argument); index++ {
		if strings.HasPrefix(argument[index:], VariablePrefix) {
			value, length, err := ExpandVariable(argument[index:], r.LookupEnv)
			if err != nil {
				return "", errors.Join(ErrUnsupportedExpansion, err)
			}
			builder.WriteString(value)
			index += length - 1
			continue
		}
		if argument[index] != '%' {
			builder.WriteByte(argument[index])
			continue
		}
		if index+1 >= len(argument) {
			return "", ErrUnsupportedExpansion
		}
		index++
		if argument[index] == '%' {
			builder.WriteByte('%')
			continue
		}
		value, ok := r.Tokens[argument[index]]
		if !ok {
			return "", ErrUnsupportedExpansion
		}
		builder.WriteString(value)
	}
	return builder.String(), nil
}
