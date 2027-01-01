package validate

import (
	"regexp"
	"strings"
)

// ここにあるのは、ブラウザにも同じ結果を出してほしい規則である。
//
// パターンは文字列として持つ。そのまま TypeScript の RegExp へ渡すからで、
// 表記が 2 つあれば、いつか片方だけが直る。使ってよいのは Go の RE2 と JavaScript の
// 両方が同じ意味で読む書き方だけ。文字クラス、アンカー、回数指定に限る。後方参照も
// 先読みも書かない。
//
// 守る契約は「ブラウザはサーバーより厳しくしない」である。緩い側にずれても
// サーバーが正しく断り、ユーザーは理由を受け取る。厳しい側にずれると、正しい入力が
// 画面で止められる。そちらだけが直せない失敗である。cmd/rulegen が両方の側へ
// この表と、判定を突き合わせるためのコーパスを配る。
const (
	// GroupSegmentPattern は、グループ名の 1 区切りが従う形である。
	//
	// 先頭は英数字でなければならない。`-` で始まる名前はディレクトリ名になり、
	// その表記は Include のパスに現れる。alias で同じ理由から拒んでいるのと同じ
	// 危うさである。長らく Go はこれを受け入れ、画面だけが断っていた。
	//
	// 長さは含めず、MaxGroupSegmentBytes で別に見る。パターンに含めると、断った理由が
	// 文字の種類なのか長さなのかを、画面が見分けられない。
	GroupSegmentPattern = `^[A-Za-z0-9][A-Za-z0-9._-]*$`
	// KeyFileNamePattern は、鍵のファイル名が従う形である。先頭の `.`、`/`、`..` の
	// セグメントはこの形では書けないので、~/.ssh の外のファイルは指定できない。
	//
	// 長さは GroupSegmentPattern と同じ理由で含めず、MaxKeyFileNameBytes で別に見る。
	KeyFileNamePattern = `^[A-Za-z0-9][A-Za-z0-9._-]*$`
	// AliasPattern は、Host alias が従う形である。
	AliasPattern = `^[A-Za-z0-9][A-Za-z0-9._-]*$`
	// HostnamePattern は DNS 名と IPv4 リテラルに使う。IPv6 は圧縮表記の先頭や末尾が
	// ':' になりうるので、この形では判定しない。
	HostnamePattern = `^[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?$`
)

const (
	// MaxGroupSegments は、グループがネストできる深さの上限である。
	//
	// この制限は鍵スキャナー由来である。~/.ssh から最大 8 階層を歩き、"keys" 自体が
	// そのうち 1 つを消費するので、7 段目のグループの中にある鍵は depth_exceeded と
	// して一覧から消える。受け入れてから取りこぼすより、名前を拒む方がよい。
	MaxGroupSegments = 6
	// MaxGroupSegmentBytes は鍵 vault のファイル名ポリシーに合わせてある。
	MaxGroupSegmentBytes = 64
	// MaxKeyFileNameBytes は、api/openapi.yaml の fileName と newName の maxLength と同じ。
	MaxKeyFileNameBytes = 64
	// PublicKeyExtension は、秘密鍵の名前の後ろに付いて公開鍵を表す。秘密鍵をこの名前に
	// すると、名前だけでは公開鍵と見分けられない。
	PublicKeyExtension = ".pub"
)

// ReservedNames は、OpenSSH とこのアプリケーションが ~/.ssh の中で既に意味を
// 与えている名前である。
//
// グループ名にも鍵のファイル名にも、同じ一覧が効く。どちらも ~/.ssh の直下に
// その表記を作る操作だからである。`config` という名前の鍵を空のワークスペースに
// 生成すれば、エントリ設定ファイルが作られてその中身が秘密鍵になり、`keys` という
// 名前の鍵は、あとでグループを作るときに要る `keys/` と同じ場所を取り合う。
//
// internal/application と internal/keys はこの一覧を共有する。別々に持つと、
// 片方にだけ名前が足りない状態が起きる。
//
// 比較は大小文字を区別しない。既定の macOS ボリュームは "Config" と "config" を
// 同じディレクトリエントリとして扱う。
//
// 並びは決めてある。生成物が呼び出しごとに変わると、verify-generated が意味の無い
// 差分を出す。
var ReservedNames = []string{
	"authorized_keys",
	"authorized_keys2",
	"config",
	"connections",
	"environment",
	"keys",
	"known_hosts",
	"known_hosts2",
	"rc",
	"sshc",
}

var (
	groupSegment = regexp.MustCompile(GroupSegmentPattern)
	keyFileName  = regexp.MustCompile(KeyFileNamePattern)
	reserved     = func() map[string]bool {
		set := make(map[string]bool, len(ReservedNames))
		for _, name := range ReservedNames {
			set[name] = true
		}
		return set
	}()
)

// GroupName は、この表記を connections の下のディレクトリとして受け付けてよいかを
// 報告する。
func GroupName(name string) error {
	if name == "" || strings.ContainsRune(name, '\x00') {
		return ErrInvalidGroupName
	}
	segments := strings.Split(name, "/")
	if len(segments) > MaxGroupSegments {
		return ErrInvalidGroupName
	}
	for _, segment := range segments {
		if err := GroupSegment(segment); err != nil {
			return err
		}
	}
	return nil
}

// Reserved は、この表記が ~/.ssh の中で既に意味を持つかを報告する。
//
// 比較は大小文字を区別しない。既定の macOS ボリュームは "Config" と "config" を
// 同じディレクトリエントリとして扱う。
func Reserved(name string) bool { return reserved[strings.ToLower(name)] }

// GroupSegment は、区切りひとつを見る。長さはバイトで数える。
func GroupSegment(segment string) error {
	if len(segment) > MaxGroupSegmentBytes || !groupSegment.MatchString(segment) {
		return ErrInvalidGroupName
	}
	if Reserved(segment) {
		return ErrInvalidGroupName
	}
	return nil
}

// KeyFileName は、鍵のファイル名として受け付けてよいかを報告する。
func KeyFileName(name string) error {
	if len(name) > MaxKeyFileNameBytes || !keyFileName.MatchString(name) {
		return ErrInvalidKeyFileName
	}
	if strings.HasSuffix(name, PublicKeyExtension) || Reserved(name) {
		return ErrInvalidKeyFileName
	}
	return nil
}
