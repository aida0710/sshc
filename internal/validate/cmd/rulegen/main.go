// Command rulegen は、ブラウザにも同じ答えを出してほしい規則を web 側へ配る。
//
// 配るのは 2 つである。ひとつは表（予約語・パターン・上限・行の残りを値にする
// キーワード）で、TypeScript の定数として出す。もうひとつは適合コーパスで、
// 入力の一覧と、それらに対する Go の判定を持つ。
//
// 守る契約は「ブラウザはサーバーより厳しくしない」である。コーパスがあれば、
// それを検査として書ける。Go が通す入力を web が断ったら赤くなる。逆向き（web の
// 方が緩い）は赤くしない: サーバーが正しく断り、ユーザーは理由を受け取るからである。
//
// 整形（OpenSSH の引用）だけは別で、緩い厳しいの軸が無い。同じ入力から同じ文字列
// が出ることを見る。出なければ、画面が見せているものと保存されるものが違う。
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"sshc/internal/config"
	"sshc/internal/effective"
	"sshc/internal/snippets"
	"sshc/internal/terminalworkspace"
	"sshc/internal/validate"
)

// corpus は、両方の側へ突き合わせてほしい入力の全体である。
//
// 並びは決めてある。生成物が呼び出しごとに変われば、verify-generated が意味の
// 無い差分を出す。
type corpus struct {
	GroupName []verdict `json:"groupName"`
	HostName  []verdict `json:"hostName"`
	Alias     []verdict `json:"alias"`
	// KeyFileName は、鍵を作るときと名前を変えるときのファイル名である。
	KeyFileName []verdict `json:"keyFileName"`
	// DirectDestination は、保存していない接続先 user@host[:port] である。
	DirectDestination []verdict     `json:"directDestination"`
	Port              []portVerdict `json:"port"`
	Render            []renderCase  `json:"render"`
	Parse             []parseCase   `json:"parse"`
}

type verdict struct {
	Input string `json:"input"`
	Valid bool   `json:"valid"`
	// Why は、この入力を一覧に入れた理由である。赤くなった人が読むのはここである。
	Why string `json:"why"`
}

type portVerdict struct {
	Input int    `json:"input"`
	Valid bool   `json:"valid"`
	Why   string `json:"why"`
}

type renderCase struct {
	Input []string `json:"input"`
	// Output は、Go が書き出す 1 行。Refused なら空である。
	Output  string `json:"output"`
	Refused bool   `json:"refused"`
	Why     string `json:"why"`
}

type parseCase struct {
	Input string `json:"input"`
	// Values は Go が読み取った引数。Refused なら null である。
	Values  []string `json:"values"`
	Refused bool     `json:"refused"`
	Why     string   `json:"why"`
}

func main() {
	root := "."
	if len(os.Args) > 1 {
		root = os.Args[1]
	}
	if err := write(root); err != nil {
		fmt.Fprintln(os.Stderr, "rulegen:", err)
		os.Exit(1)
	}
}

func write(root string) error {
	directory := filepath.Join(root, "web", "src", "rules")
	if err := os.MkdirAll(directory, 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(directory, "generated.ts"), []byte(constants()), 0o644); err != nil {
		return err
	}
	body, err := json.MarshalIndent(build(), "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(directory, "corpus.generated.json"), append(body, '\n'), 0o644); err != nil {
		return err
	}
	if err := writeShortcutRules(directory); err != nil {
		return err
	}
	if err := writeKeyBarRules(directory); err != nil {
		return err
	}
	if err := writeTerminalIdentities(directory); err != nil {
		return err
	}
	return writeForwardedFileRoutes(directory)
}

func constants() string {
	var out strings.Builder
	out.WriteString(`// 生成物である。手で編集しない。
//
// 出どころは internal/validate で、配っているのは cmd/rulegen である。
// 変えるならあちらを変えて make generate を走らせること。
//
// パターンは Go の RE2 と JavaScript が同じ意味で読む書き方に限ってある。
// 文字クラス・アンカー・回数指定だけで、後方参照も先読みも無い。

`)
	fmt.Fprintf(&out, "export const groupSegmentPattern = /%s/;\n", validate.GroupSegmentPattern)
	fmt.Fprintf(&out, "export const keyFileNamePattern = /%s/;\n", validate.KeyFileNamePattern)
	fmt.Fprintf(&out, "export const aliasPattern = /%s/;\n", validate.AliasPattern)
	fmt.Fprintf(&out, "export const hostnamePattern = /%s/;\n", validate.HostnamePattern)
	fmt.Fprintf(&out, "export const directUserPattern = /%s/;\n\n", validate.DirectUserPattern)
	fmt.Fprintf(&out, "export const maxGroupSegments = %d;\n", validate.MaxGroupSegments)
	fmt.Fprintf(&out, "export const maxGroupSegmentBytes = %d;\n", validate.MaxGroupSegmentBytes)
	fmt.Fprintf(&out, "export const maxKeyFileNameBytes = %d;\n", validate.MaxKeyFileNameBytes)
	fmt.Fprintf(&out, "export const publicKeyExtension = %q;\n", validate.PublicKeyExtension)
	fmt.Fprintf(&out, "export const maxAliasLength = %d;\n", validate.MaxAliasLength)
	fmt.Fprintf(&out, "export const maxHostnameLength = %d;\n", validate.MaxHostnameLength)
	fmt.Fprintf(&out, "export const maxUserLength = %d;\n", validate.MaxUserLength)
	fmt.Fprintf(&out, "export const maxDirectDestinationLength = %d;\n", validate.MaxDirectDestinationLength)
	fmt.Fprintf(&out, "export const maxWorkspaceNameCharacters = %d;\n", terminalworkspace.MaxNameRunes)
	fmt.Fprintf(&out, "export const maxSnippetNameBytes = %d;\n", snippets.MaxNameBytes)
	fmt.Fprintf(&out, "export const maxSnippetDescriptionBytes = %d;\n", snippets.MaxDescriptionBytes)
	fmt.Fprintf(&out, "export const maxSnippetCommandBytes = %d;\n", snippets.MaxCommandBytes)
	fmt.Fprintf(&out, "export const maxSnippetVariables = %d;\n", snippets.MaxVariables)
	fmt.Fprintf(&out, "export const maxSnippetVariableValueBytes = %d;\n", snippets.MaxVariableValueBytes)
	fmt.Fprintf(&out, "export const maxSnippetSteps = %d;\n", snippets.MaxSteps)
	fmt.Fprintf(&out, "export const maxSnippetStepWaitBytes = %d;\n", snippets.MaxWaitBytes)
	fmt.Fprintf(&out, "export const maxSnippetStepSendBytes = %d;\n\n", snippets.MaxStepSendBytes)
	out.WriteString("// ~/.ssh の中で既に意味を持つ名前。グループ名にも鍵のファイル名にも効く。\n")
	out.WriteString("// どちらも ~/.ssh の直下にその綴りを作る操作だからである。\n")
	out.WriteString("//\n")
	out.WriteString("// 大小文字を区別しない。既定の macOS ボリュームは \"Config\" と\n")
	out.WriteString("// \"config\" を同じディレクトリエントリとして扱う。\n")
	out.WriteString("export const reservedNames: ReadonlySet<string> = new Set([\n")
	for _, name := range validate.ReservedNames {
		fmt.Fprintf(&out, "  %q,\n", name)
	}
	out.WriteString("]);\n\n")
	out.WriteString("// 新しく付ける接続名に使えない名前。SFTP の API が、接続名を入れる段に同じ名前の固定のルートを置いている。\n")
	out.WriteString("// ルーターは大文字と小文字を区別するので、同じ表記だけが重なる。\n")
	out.WriteString("export const reservedAliases: ReadonlySet<string> = new Set([\n")
	for _, alias := range validate.ReservedAliases {
		fmt.Fprintf(&out, "  %q,\n", alias)
	}
	out.WriteString("]);\n\n")
	out.WriteString("// 値が行の残りそのものであるキーワード（小文字）。値を引数に分けず、引用し直さずに書く。\n")
	out.WriteString("// 値を読むのはシェルで、引用し直すとシェルが読む文字列が変わる。\n")
	out.WriteString("export const restOfLineKeywords: ReadonlySet<string> = new Set([\n")
	for _, keyword := range effective.RestOfLineKeywords() {
		fmt.Fprintf(&out, "  %q,\n", keyword)
	}
	out.WriteString("]);\n")
	return out.String()
}

// groupNames は、グループ名について両方の側へ突き合わせてほしい入力である。
//
// 食い違いが実際に出ていたものを先に置く。予約語の 4 つは、画面が緑を出して
// サーバーが断っていた組で、先頭の `-` は逆に画面だけが断っていた組である。
var groupNames = []struct{ input, why string }{
	{"work", "ふつうの名前"},
	{"work/eu", "入れ子"},
	{"rc", "予約語。画面が緑を出してサーバーが断っていた 4 つのひとつ"},
	{"environment", "同上"},
	{"known_hosts2", "同上"},
	{"authorized_keys2", "同上"},
	{"config", "予約語。両方が断っていた"},
	{"CONFIG", "予約語の大小違い。macOS は同じディレクトリエントリとして扱う"},
	{"-foo", "先頭の `-`。画面だけが断っていた。いまは両方が断る"},
	{".hidden", "先頭の `.`"},
	{"a/b/c/d/e/f", "深さちょうど"},
	{"a/b/c/d/e/f/g", "深さ超過"},
	{"", "空"},
	{"with space", "空白"},
	{"日本語", "ASCII の外"},
	{"a..b", "連続する点。ディレクトリ名としては通る"},
	{strings.Repeat("a", 64), "長さちょうど"},
	{strings.Repeat("a", 65), "長さ超過"},
}

var hostNames = []struct{ input, why string }{
	{"example.com", "DNS 名"},
	{"203.0.113.10", "IPv4"},
	{"::1", "圧縮 IPv6。先頭が ':' なので文字集合では判定できない"},
	{"2001:db8::1", "圧縮 IPv6"},
	{"fe80::1%eth0", "zone 識別子。Go は断る"},
	{"[2001:db8::1]", "角括弧付き。Go は断る"},
	{"::ffff:01.2.3.4", "IPv4 射影の先頭ゼロ。net.ParseIP は断る"},
	{"::ffff:1.2.3.4", "IPv4 射影"},
	{"-lead.example", "先頭の `-`"},
	{"trail-.example", "末尾の `-`"},
	{"", "空"},
	{strings.Repeat("a", 256), "長さ超過"},
}

var aliases = []struct{ input, why string }{
	{"bastion", "ふつう"},
	{"build-01", "ハイフン"},
	{"-oProxyCommand=id", "先頭の `-`。option に化ける綴り"},
	{"has space", "空白"},
	{`quote"inside`, "二重引用符"},
	{"*", "パターン。alias ではない"},
	{"", "空"},
	{strings.Repeat("a", 65), "長さ超過"},
}

var keyFileNames = []struct{ input, why string }{
	{"id_ed25519", "ふつうの名前"},
	{"work.laptop-2", "点とハイフン"},
	{"config_backup", "予約語で始まるだけの名前"},
	{"config", "予約語。文字の種類と長さは条件を満たす"},
	{"Known_Hosts", "予約語の大小違い"},
	{"id_work.pub", "公開鍵の名前"},
	{"id_work-cert.pub", "証明書の名前"},
	{"pub", "拡張子ではない pub"},
	{"-work", "先頭の `-`"},
	{".hidden", "先頭の `.`"},
	{"keys/work", "パスの区切り"},
	{"with space", "空白"},
	{"仕事用", "ASCII の外"},
	{"", "空"},
	{strings.Repeat("a", 64), "長さちょうど"},
	{strings.Repeat("a", 65), "長さ超過"},
}

var directDestinations = []struct{ input, why string }{
	{"deploy@10.0.0.5", "IPv4"},
	{"deploy@10.0.0.5:2222", "ポートあり"},
	{"deploy@web.example.com", "DNS 名"},
	{"deploy@2001:db8::1", "角括弧の無い IPv6。ポートは書けない"},
	{"deploy@[2001:db8::1]:2222", "角括弧の IPv6 とポート"},
	{"user@corp.example@web", "ユーザー名の @。最後の @ で分ける"},
	{"web-01", "@ が無い。接続名である"},
	{"@host", "ユーザー名が空"},
	{"deploy@", "ホスト名が空"},
	{"deploy@host:0", "ポートが範囲外"},
	{"deploy@host:http", "ポートが数でない"},
	{"deploy@[2001:db8::1", "角括弧が閉じていない"},
	{"-oProxyCommand=x@host", "ユーザー名の先頭の `-`"},
	{"de$(id)ploy@host", "シェルが読む文字。%r に入る"},
	{"de{ploy@host", "ブレース。valid_ruser が断る"},
	{"de}ploy@host", "ブレース。valid_ruser が断る"},
	{"de ploy@host", "ユーザー名の空白"},
	{"deploy@-host", "ホスト名の先頭の `-`"},
}

var ports = []struct {
	input int
	why   string
}{
	{22, "既定"},
	{1, "下限"},
	{65535, "上限"},
	{0, "範囲外"},
	{65536, "範囲外"},
	{-1, "負"},
}

var renderCases = []struct {
	input []string
	why   string
}{
	{[]string{"simple"}, "そのまま"},
	{[]string{"has space"}, "空白があるので引用する"},
	{[]string{""}, "空の値も引用で表す"},
	{[]string{"#comment"}, "`#` 始まりは引用しないとコメントになる"},
	{[]string{`quote"inside`}, "二重引用符。引用して \\\" と書く"},
	{[]string{"it's"}, "一重引用符も引用を開くので引用する"},
	{[]string{`C:\Users\me\.ssh\id`}, "エスケープにならないバックスラッシュはそのまま"},
	{[]string{`C:\dir\`}, "末尾のバックスラッシュは次の空白をエスケープするので引用して二重にする"},
	{[]string{"line\nbreak"}, "改行。設定の行に書けないので Go は断る"},
	{[]string{"a", "b c"}, "複数の値"},
	{[]string{"tab\there"}, "タブがあるので引用する"},
}

var parseCases = []struct{ input, why string }{
	{"a b", "ふつう"},
	{`a "b c"`, "引用された値"},
	{`"unbalanced`, "閉じない引用。Go は非構造化として扱う"},
	{`a"b`, "語の途中で開いて閉じない引用"},
	{`a"b c"d`, "語の途中で開閉する引用。OpenSSH の argv_split と同じく一語になる"},
	{`"a"b`, "引用の直後に文字が続く。一語になる"},
	{`'single quoted' x`, "一重引用符"},
	{`my\ key`, "引用の外の \\ と空白はエスケープ"},
	{`"esc\"aped"`, "引用の中のエスケープした二重引用符"},
	{`C:\Users\me`, "エスケープにならないバックスラッシュはそのまま"},
	{"  spaced  out  ", "前後と間の空白"},
	{"", "空"},
}

func build() corpus {
	built := corpus{}
	for _, item := range groupNames {
		built.GroupName = append(built.GroupName, verdict{
			Input: item.input, Valid: validate.GroupName(item.input) == nil, Why: item.why,
		})
	}
	for _, item := range hostNames {
		built.HostName = append(built.HostName, verdict{
			Input: item.input, Valid: validate.Hostname(item.input) == nil, Why: item.why,
		})
	}
	for _, item := range aliases {
		built.Alias = append(built.Alias, verdict{
			Input: item.input, Valid: validate.Alias(item.input) == nil, Why: item.why,
		})
	}
	for _, item := range keyFileNames {
		built.KeyFileName = append(built.KeyFileName, verdict{
			Input: item.input, Valid: validate.KeyFileName(item.input) == nil, Why: item.why,
		})
	}
	for _, item := range directDestinations {
		_, accepted := validate.ParseDirectDestination(item.input)
		built.DirectDestination = append(built.DirectDestination, verdict{
			Input: item.input, Valid: accepted, Why: item.why,
		})
	}
	for _, item := range ports {
		built.Port = append(built.Port, portVerdict{
			Input: item.input, Valid: validate.Port(item.input) == nil, Why: item.why,
		})
	}
	for _, item := range renderCases {
		built.Render = append(built.Render, renderCase{
			Input: item.input, Output: renderLine(item.input), Refused: renderLine(item.input) == "" && len(item.input) > 0 && refuses(item.input), Why: item.why,
		})
	}
	for _, item := range parseCases {
		values, refused := parseLine(item.input)
		built.Parse = append(built.Parse, parseCase{
			Input: item.input, Values: values, Refused: refused, Why: item.why,
		})
	}
	return built
}

// renderLine は、値の並びを 1 行の引数部分として書き出す。断られたら空を返す。
func renderLine(values []string) string {
	var parts []string
	for _, value := range values {
		argument, err := config.RenderArgument("", value)
		if err != nil {
			return ""
		}
		parts = append(parts, argument.Raw)
	}
	return strings.Join(parts, " ")
}

func refuses(values []string) bool {
	for _, value := range values {
		if _, err := config.RenderArgument("", value); err != nil {
			return true
		}
	}
	return false
}

// parseLine は、引数部分ひとつを Go に読ませる。
//
// 公開のアクセス URLを通す。行を組み立てて config.Parse に渡し、読み取れた値を見る。
// 非構造化として扱われた行は Values を持たないので、それが断りである。
func parseLine(input string) ([]string, bool) {
	file := config.Parse([]byte("Host " + input + "\n"))
	if len(file.Lines) == 0 || file.Lines[0].Kind != config.LineDirective {
		return nil, true
	}
	values := file.Lines[0].Values()
	if values == nil {
		return []string{}, false
	}
	return values, false
}
