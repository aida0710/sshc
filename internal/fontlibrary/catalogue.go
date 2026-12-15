// Package fontlibrary は、ユーザーが［ダウンロード］を押したときにだけ取得する、画面とターミナルのフォントを持つ。
//
// 取得するファイルは、この一覧に書いたものだけである。取得元のコミット、大きさ、SHA-256 をバイナリに固定し、
// 一致しないファイルは置かない。
package fontlibrary

// sourceCommit は、フォントを取得する google/fonts のコミットである。フォントを足すか新しくするときは、この値と
// 下の一覧の Bytes・SHA256 を一緒に変える。
const sourceCommit = "99c71a05dd6b9e1224bd42d3ecef52ad91f72f65"

// Source は、Face.Path の前に付ける取得元である。
const Source = "https://raw.githubusercontent.com/google/fonts/" + sourceCommit + "/"

// Use は、フォントを選べる場所である。
type Use string

const (
	UseTerminal  Use = "terminal"
	UseInterface Use = "interface"
)

// Face は、フォントの1つのファイルである。
type Face struct {
	// Path は、取得元のリポジトリの中の場所である。
	Path   string
	Bytes  int64
	SHA256 string
	// Weight は、CSS の font-weight に書く太さである。可変フォントは「300 700」のように範囲で書く。
	Weight string
	Italic bool
}

// Family は、選べるフォント1つである。どれも SIL Open Font License 1.1 で配られている。
type Family struct {
	// Name は、設定に保存する名前である。
	Name  string
	Label string
	Use   Use
	Faces []Face
}

// Bytes は、ダウンロードの大きさの合計である。
func (f Family) Bytes() int64 {
	total := int64(0)
	for _, face := range f.Faces {
		total += face.Bytes
	}
	return total
}

// Catalogue は、選べるフォントを、画面に並べる順に返す。
func Catalogue() []Family {
	return []Family{
		{Name: "fira-code", Label: "Fira Code", Use: UseTerminal, Faces: []Face{
			{Path: "ofl/firacode/FiraCode[wght].ttf", Bytes: 260364, SHA256: "9335b082b3c7850d98a64b584f3417f65355f3471278bb5eeb8c6c0e8657aeeb", Weight: "300 700"},
		}},
		{Name: "source-code-pro", Label: "Source Code Pro", Use: UseTerminal, Faces: []Face{
			{Path: "ofl/sourcecodepro/SourceCodePro[wght].ttf", Bytes: 212340, SHA256: "b400fc584e10aff25d0e775ce181b4fc1c5ea1b5dc37b81aeb2084375b945790", Weight: "200 900"},
			{Path: "ofl/sourcecodepro/SourceCodePro-Italic[wght].ttf", Bytes: 174852, SHA256: "6db77d25aa7b30eff449305b5c998e475694c74d398421127ea5a60f536413cd", Weight: "200 900", Italic: true},
		}},
		{Name: "ibm-plex-mono", Label: "IBM Plex Mono", Use: UseTerminal, Faces: []Face{
			{Path: "ofl/ibmplexmono/IBMPlexMono-Regular.ttf", Bytes: 135580, SHA256: "6a3412f058c7d8dfd9170c41e85ade48e5156ecb89356110ca57a0a27734af46", Weight: "400"},
			{Path: "ofl/ibmplexmono/IBMPlexMono-Bold.ttf", Bytes: 137784, SHA256: "ac27abd6450a64dd94467580a02fe6235156d5b92f2926ebbc8e7489df64e0be", Weight: "700"},
			{Path: "ofl/ibmplexmono/IBMPlexMono-Italic.ttf", Bytes: 143920, SHA256: "3362fc791b0652193328b862c1c5f23a789bc7288b1617fa63302f88689a2a34", Weight: "400", Italic: true},
			{Path: "ofl/ibmplexmono/IBMPlexMono-BoldItalic.ttf", Bytes: 144512, SHA256: "af4e05a761e98c1adf064c48a6352c9bec1a6ad70982cd2a544149323391f98e", Weight: "700", Italic: true},
		}},
		{Name: "cascadia-code", Label: "Cascadia Code", Use: UseTerminal, Faces: []Face{
			{Path: "ofl/cascadiacode/CascadiaCode[wght].ttf", Bytes: 727940, SHA256: "30f2e14a5c389b346b1fce110c4ddcf0dc5ce8265faf5eca2ab7323f49dba590", Weight: "200 700"},
			{Path: "ofl/cascadiacode/CascadiaCode-Italic[wght].ttf", Bytes: 530444, SHA256: "33559b4beb60523b824e25a416b5de2779a9bc7c7ce32ce128490b42acbf4681", Weight: "200 700", Italic: true},
		}},
		{Name: "m-plus-1-code", Label: "M PLUS 1 Code", Use: UseTerminal, Faces: []Face{
			{Path: "ofl/mplus1code/MPLUS1Code[wght].ttf", Bytes: 3933000, SHA256: "ff68678c5bd7e9d9d6ab6d57e4355aabe30f6b8f8bff9bd59baf6a7807dcfd36", Weight: "100 700"},
		}},
		{Name: "biz-udpgothic", Label: "BIZ UDPGothic", Use: UseInterface, Faces: []Face{
			{Path: "ofl/bizudpgothic/BIZUDPGothic-Regular.ttf", Bytes: 4669688, SHA256: "258d7156c165f2ff774b6efee637c22c3b950de0d8a10e501137061bc8085d01", Weight: "400"},
			{Path: "ofl/bizudpgothic/BIZUDPGothic-Bold.ttf", Bytes: 4640596, SHA256: "30eba52fc837e8b62c97d4b82e6706583149fb7294e3712dd71a655eaea80a90", Weight: "700"},
		}},
		{Name: "noto-sans-jp", Label: "Noto Sans JP", Use: UseInterface, Faces: []Face{
			{Path: "ofl/notosansjp/NotoSansJP[wght].ttf", Bytes: 9589900, SHA256: "c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f", Weight: "100 900"},
		}},
		{Name: "line-seed-jp", Label: "LINE Seed JP", Use: UseInterface, Faces: []Face{
			{Path: "ofl/lineseedjp/LINESeedJP-Regular.ttf", Bytes: 3663744, SHA256: "5bd423688e032442b377e14687a629e7b2429998c10b9b06936537e7263493a5", Weight: "400"},
			{Path: "ofl/lineseedjp/LINESeedJP-Bold.ttf", Bytes: 3776608, SHA256: "53490f437af892d2ae7cf3bdc5ebef9db33ded119d2a53a6d447ac451d61fbd7", Weight: "700"},
		}},
	}
}
