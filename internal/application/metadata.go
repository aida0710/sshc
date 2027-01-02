package application

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"sshc/internal/effective"
	"sshc/internal/remoteos"
	"sshc/internal/storage"
	"sshc/internal/terminal"
	"sshc/internal/textencoding"
	"sshc/internal/vpn"
)

const (
	// MetadataSchemaVersion はこのビルドが書き込むバージョンである。10 で、設定を全体の設定と
	// プリセットに分けた（settings_global.go、settings_presets.go）。11 は形を変えていない。
	// 11 より前のビルドが知らない VPN の方式（tailscale）のプロファイルを、前のビルドに
	// 読ませないための境界である。前のビルドは知らない方式のプロファイルがあると保存できなく
	// なるので、バージョンで先に断るほうが、何が起きたかがユーザーに分かる。
	MetadataSchemaVersion = 11
	// sameShapeMetadataSchemaVersion は、今の schema と同じ形で、そのまま読める schema である。
	// 次に保存するときに、今の schema で書く。
	sameShapeMetadataSchemaVersion = 10
	MetadataFileName               = storage.MetadataFileName
	DefaultGroupsFile              = "groups.sshc.conf"
)

var (
	ErrMetadataVersion  = errors.New("metadata schema version is not supported")
	ErrMetadataSecret   = errors.New("metadata may not contain key material")
	ErrMetadataPath     = errors.New("metadata host path must be relative to the ssh directory")
	ErrMetadataGroup    = errors.New("metadata group definition is invalid")
	ErrMetadataTerminal = errors.New("metadata terminal settings are invalid")
	ErrMetadataEncoding = errors.New("metadata terminal encoding is invalid")
	ErrMetadataOS       = errors.New("metadata operating system is invalid")
	// ErrMetadataDuplicateHost は、同じ接続の entry が 2 つあることを表す。schema 9 より
	// 前の形で、移行（DecodeMetadata）だけが 1 つにする。
	ErrMetadataDuplicateHost = errors.New("metadata has two entries for one connection")
)

var secretMarkers = []string{"-----BEGIN", "PRIVATE KEY", "ssh-rsa ", "ssh-ed25519 ", "ecdsa-sha2-"}

type HostIdentity struct {
	Path  string `json:"path"`
	Alias string `json:"alias"`
}

func (identity HostIdentity) IsZero() bool { return identity.Path == "" || identity.Alias == "" }

// Setting は、グループがメンバーに提供する 1 個のディレクティブである。
type Setting struct {
	Keyword string   `json:"keyword"`
	Values  []string `json:"values"`
}

// HostMetadata は 1 個のホストに付随する、UI 専用の情報である。
type HostMetadata struct {
	Identity          HostIdentity `json:"identity"`
	Tags              []string     `json:"tags,omitempty"`
	Colour            string       `json:"colour,omitempty"`
	Order             int          `json:"order,omitempty"`
	OS                string       `json:"os,omitempty"`
	DetectedOS        string       `json:"detectedOS,omitempty"`
	DetectedOSBinding string       `json:"detectedOSBinding,omitempty"`
	Orphan            bool         `json:"orphan,omitempty"`
	// Appearance は、この接続を開いたときのターミナルの見た目である。
	Appearance *TerminalAppearance `json:"appearance,omitempty"`
	// Encoding は、接続先との間で使う文字コード。空はUTF-8である。
	Encoding string `json:"encoding,omitempty"`
	// VPN は、この接続へ届くために通るVPNプロファイルの名前である。
	//
	// 空ならVPNを通らない。ssh_configには書かない。OpenSSHが解釈する語では
	// なく、sshcだけが持つ紐付けだからである。
	VPN string `json:"vpn,omitempty"`
	// PasswordSaveDeclinedBinding は、ターミナルで打ったパスワードを Vault に保存しないと答えた
	// ときの認証先の digest である（AuthenticationBinding）。同じ認証先には二度と尋ねない。engine が書く。
	PasswordSaveDeclinedBinding string `json:"passwordSaveDeclinedBinding,omitempty"`
	// Tmux は、この接続をシェルの代わりに tmux で開くかである（sshclient/tmux.go）。
	//
	// ssh_configのRemoteCommandには書かない。書くと`ssh host コマンド`やscpが断られる。
	Tmux bool `json:"tmux,omitempty"`
}

// TerminalAppearance は、ターミナルの見た目の選択である。
type TerminalAppearance struct {
	Palette string `json:"palette,omitempty"`
	// LightPalette は、画面のテーマがライトのあいだに使う配色の名前である。theme はテーマに合わせる。空なら Palette と同じ。
	LightPalette string `json:"lightPalette,omitempty"`
	Font         string `json:"font,omitempty"`
	// FontFamily は、名前で書いたフォントの並びである。空でなければ Font より先に使う。
	FontFamily string `json:"fontFamily,omitempty"`
	// Background は、置いてある画像の名前である。中身は運ばない。
	Background string `json:"background,omitempty"`
	// BackgroundTint は、画像の上にかぶせる濃さ（0〜100）である。
	BackgroundTint *int `json:"backgroundTint,omitempty"`
	// BackgroundColor は、配色の地の色の代わりに使う色である（#rrggbb、小文字）。空なら配色の地の色。
	BackgroundColor string `json:"backgroundColor,omitempty"`
	// CursorStyle は、カーソルの形である。空ならブロック、bar・underline はバー・下線。
	CursorStyle string `json:"cursorStyle,omitempty"`
	// CursorBlink は、カーソルを点滅させるか。nil なら点滅させる。
	CursorBlink *bool `json:"cursorBlink,omitempty"`
	// CursorInactiveStyle は、ターミナルにフォーカスが無いあいだのカーソルの形である。空なら枠だけ、none は出さない。
	CursorInactiveStyle string `json:"cursorInactiveStyle,omitempty"`
	// CursorWidth は、カーソルの形がバーのときの太さ（px）である。0 なら 1。
	CursorWidth int `json:"cursorWidth,omitempty"`
	// CursorColor は、カーソルの色である（#rrggbb、小文字）。空なら配色のカーソルの色。
	CursorColor string `json:"cursorColor,omitempty"`
	// SelectionBackground と SelectionForeground は、選択範囲の地の色と文字の色である（#rrggbb、小文字）。
	// 空なら、地は配色の色、文字はそのままの色。
	SelectionBackground string `json:"selectionBackground,omitempty"`
	SelectionForeground string `json:"selectionForeground,omitempty"`
	// FontWeight と FontWeightBold は、通常の文字と太字の太さである（100〜900、100 刻み）。0 なら 400 と 700。
	FontWeight     int `json:"fontWeight,omitempty"`
	FontWeightBold int `json:"fontWeightBold,omitempty"`
	// BoldInBrightColors は、太字を ANSI の明るい色で描くか。nil なら明るい色で描く。
	BoldInBrightColors *bool `json:"boldInBrightColors,omitempty"`
	// MinimumContrastRatio は、文字と地の色の最小のコントラスト比（1〜21）である。0 なら色を変えない。
	MinimumContrastRatio float64 `json:"minimumContrastRatio,omitempty"`
	// LineHeight は、行の高さの倍率（1〜2）である。0 なら 1。
	LineHeight float64 `json:"lineHeight,omitempty"`
	// LetterSpacing は、字と字のあいだに足す幅（px）である。
	LetterSpacing int `json:"letterSpacing,omitempty"`
	// Padding は、字の周りの余白（px）である。0 なら 8。
	Padding int `json:"padding,omitempty"`
	// BackgroundFit は、背景画像の置き方である。空なら隙間なく覆う。
	BackgroundFit string `json:"backgroundFit,omitempty"`
	// BackgroundPosition は、背景画像を寄せる位置である。空なら中央。
	BackgroundPosition string `json:"backgroundPosition,omitempty"`
}

// Empty は、何も選ばれていないことを返す。
func (appearance TerminalAppearance) Empty() bool { return appearance == TerminalAppearance{} }

// api/openapi.yaml の TerminalAppearance・TerminalSettings と同じ上限。契約は読み取り
// 応答にも掛かるので、範囲外を書き込ませると GET /api/v1/metadata が契約違反になる。
const (
	maxAppearanceNameLength = 64
	MaxBackgroundNameLength = 128
	maxBackgroundTint       = 100
	maxStartDirectoryLength = 4096
	// チャットのフォントサイズは、画面の文字の段階の下端（text-3xs の 10px）から上端（text-2xl の 24px）までにする。
	minConversationFontSize = 10
	maxConversationFontSize = 24
	// カーソルのバーの太さは、いちばん小さいフォントサイズ（8px）のセルの幅を超えない範囲にする。
	maxCursorWidth = 8
	// 文字の太さは、CSS の font-weight が名前を付けている 100〜900 の 100 刻みにする。
	minFontWeight  = 100
	maxFontWeight  = 900
	fontWeightStep = 100
	// コントラスト比は、同じ色どうしの 1 から、白と黒の 21 までである（WCAG の定義）。
	minContrastRatio = 1
	maxContrastRatio = 21
	// 単語の区切りの文字は、記号を並べる欄なので、ASCII の記号がすべて入る長さにする。
	maxWordSeparatorsLength = 64
	// ホイールの倍率は、xterm.js の既定の 1 を挟んで、10 分の 1 から 10 倍までにする。
	minScrollSensitivity = 0.1
	maxScrollSensitivity = 10
	// 行の高さの倍率は、xterm.js が受け付ける 1 から、行が字の倍の高さになる 2 までにする。
	minLineHeight = 1
	maxLineHeight = 2
	// 字のあいだに足す幅は、いちばん小さいフォントサイズ（8px）のセルの幅を超えない範囲にする。
	maxLetterSpacing = 8
	// 余白の下限は、字の左の余白に描くコマンドのマーカー（3px の線）が収まる幅にする。上限は、分割した狭いペインに
	// 字の領域が残る幅にする。
	minTerminalPadding = 4
	maxTerminalPadding = 32
	// 分割したときのフォーカスの無いペインは、字が読める 40% より薄くしない。
	minInactivePaneOpacity = 40
	maxInactivePaneOpacity = 100
)

// fontFamilyName は、フォントの並びの1つの名前である。画面はこの並びを、名前ごとに引用符で囲んで CSS と xterm.js の
// canvas のフォントに書く。引用符・セミコロン・括弧などを通さないので、書いた先の文の区切りを変えられない。
var fontFamilyName = regexp.MustCompile(`^[\p{L}\p{N} _.\-]+$`)

// maxFontFamilyListLength は、フォントの並びの長さの上限である。名前を数個並べても収まる長さにする。
const maxFontFamilyListLength = 256

// isFontFamilyList は、text が、コンマで区切ったフォントの名前の並びかを答える。名前の前後の空白は数えない。
func isFontFamilyList(text string) bool {
	if len(text) > maxFontFamilyListLength {
		return false
	}
	for _, name := range strings.Split(text, ",") {
		trimmed := strings.TrimSpace(name)
		if trimmed == "" || !fontFamilyName.MatchString(trimmed) {
			return false
		}
	}
	return true
}

var (
	backgroundFits      = []string{"", "contain", "stretch", "original", "tile"}
	backgroundPositions = []string{"", "top-left", "top", "top-right", "left", "right", "bottom-left", "bottom", "bottom-right"}
)

// isBackgroundColor は、color が選んでいない（空）か、ユーザーが決めた色の形（#rrggbb、小文字）かを答える。
func isBackgroundColor(color string) bool {
	return color == "" || accentColorPattern.MatchString(color)
}

func validateAppearance(appearance *TerminalAppearance) error {
	if appearance == nil {
		return nil
	}
	if len(appearance.Palette) > maxAppearanceNameLength || len(appearance.LightPalette) > maxAppearanceNameLength ||
		len(appearance.Font) > maxAppearanceNameLength {
		return fmt.Errorf("%w: appearance name", ErrMetadataTerminal)
	}
	if appearance.FontFamily != "" && !isFontFamilyList(appearance.FontFamily) {
		return fmt.Errorf("%w: fontFamily", ErrMetadataTerminal)
	}
	if len(appearance.Background) > MaxBackgroundNameLength {
		return fmt.Errorf("%w: appearance background", ErrMetadataTerminal)
	}
	if tint := appearance.BackgroundTint; tint != nil && (*tint < 0 || *tint > maxBackgroundTint) {
		return fmt.Errorf("%w: backgroundTint %d", ErrMetadataTerminal, *tint)
	}
	if !isBackgroundColor(appearance.BackgroundColor) {
		return fmt.Errorf("%w: backgroundColor %q", ErrMetadataTerminal, appearance.BackgroundColor)
	}
	if err := validateCursor(appearance); err != nil {
		return err
	}
	return validateText(appearance)
}

// validateCursor は、カーソルの形・太さ・色が、画面が描ける値かを確かめる。
func validateCursor(appearance *TerminalAppearance) error {
	if !slices.Contains([]string{"", "bar", "underline"}, appearance.CursorStyle) {
		return fmt.Errorf("%w: cursorStyle", ErrMetadataTerminal)
	}
	if !slices.Contains([]string{"", "block", "bar", "underline", "none"}, appearance.CursorInactiveStyle) {
		return fmt.Errorf("%w: cursorInactiveStyle", ErrMetadataTerminal)
	}
	if appearance.CursorWidth < 0 || appearance.CursorWidth > maxCursorWidth {
		return fmt.Errorf("%w: cursorWidth %d", ErrMetadataTerminal, appearance.CursorWidth)
	}
	if !isBackgroundColor(appearance.CursorColor) {
		return fmt.Errorf("%w: cursorColor %q", ErrMetadataTerminal, appearance.CursorColor)
	}
	return nil
}

// validateText は、選択範囲の色・文字の太さ・コントラスト比が、画面が描ける値かを確かめる。
func validateText(appearance *TerminalAppearance) error {
	if !isBackgroundColor(appearance.SelectionBackground) || !isBackgroundColor(appearance.SelectionForeground) {
		return fmt.Errorf("%w: selection colour", ErrMetadataTerminal)
	}
	if !isFontWeight(appearance.FontWeight) || !isFontWeight(appearance.FontWeightBold) {
		return fmt.Errorf("%w: fontWeight", ErrMetadataTerminal)
	}
	if ratio := appearance.MinimumContrastRatio; ratio != 0 && (ratio < minContrastRatio || ratio > maxContrastRatio) {
		return fmt.Errorf("%w: minimumContrastRatio %v", ErrMetadataTerminal, ratio)
	}
	return validateSpacing(appearance)
}

// validateSpacing は、行の高さ・字のあいだ・余白・背景画像の置き方が、画面が描ける値かを確かめる。
func validateSpacing(appearance *TerminalAppearance) error {
	if height := appearance.LineHeight; height != 0 && (height < minLineHeight || height > maxLineHeight) {
		return fmt.Errorf("%w: lineHeight %v", ErrMetadataTerminal, height)
	}
	if appearance.LetterSpacing < 0 || appearance.LetterSpacing > maxLetterSpacing {
		return fmt.Errorf("%w: letterSpacing %d", ErrMetadataTerminal, appearance.LetterSpacing)
	}
	if padding := appearance.Padding; padding != 0 && (padding < minTerminalPadding || padding > maxTerminalPadding) {
		return fmt.Errorf("%w: padding %d", ErrMetadataTerminal, padding)
	}
	if !slices.Contains(backgroundFits, appearance.BackgroundFit) || !slices.Contains(backgroundPositions, appearance.BackgroundPosition) {
		return fmt.Errorf("%w: background placement", ErrMetadataTerminal)
	}
	return nil
}

// isFontWeight は、weight が選んでいない（0）か、100〜900 の 100 刻みかを答える。
func isFontWeight(weight int) bool {
	return weight == 0 || (weight >= minFontWeight && weight <= maxFontWeight && weight%fontWeightStep == 0)
}

func (host HostMetadata) Alias() string { return host.Identity.Alias }

// GroupMetadata は 1 個のグループ名に付随する見た目（presentation）である。
type GroupMetadata struct {
	Name     string    `json:"name"`
	Colour   string    `json:"colour,omitempty"`
	Order    int       `json:"order,omitempty"`
	Hidden   bool      `json:"hidden,omitempty"`
	Settings []Setting `json:"settings,omitempty"`
}

// FileTransferSettings は、SFTP転送キューの設定のうちプリセットに入るもの（回線とマシンで
// 変えたいもの）である。自動再接続と完了した転送を消すまでの時間は全体の設定
// （GlobalFileTransferSettings）、転送の処理を止めているかはマシンの今の状態（MachineState）にある。
type FileTransferSettings struct {
	MaxConcurrent            int      `json:"maxConcurrent,omitempty"`
	LargeFileThresholdBytes  int64    `json:"largeFileThresholdBytes,omitempty"`
	LargeFileParallelism     int      `json:"largeFileParallelism,omitempty"`
	LargeFileChunkBytes      int64    `json:"largeFileChunkBytes,omitempty"`
	SpeedLimitBytesPerSecond int64    `json:"speedLimitBytesPerSecond,omitempty"`
	ExcludePatterns          []string `json:"excludePatterns,omitempty"`
}

// BackgroundSettings は背景画像ライブラリの保存方針である。
// 画像のバイト列は変換せず、ここではユーザーが許可する合計容量だけを持つ。
type BackgroundSettings struct {
	CapacityMiB int `json:"capacityMiB,omitempty"`
}

// EmbeddedTerminal は、埋め込みターミナルの設定のうちプリセットに入るものである。再接続・接続の
// ログ・OSC 52 は全体の設定（GlobalTerminalSettings）にある。
type EmbeddedTerminal struct {
	MaxSessions     int `json:"maxSessions,omitempty"`
	ScrollbackBytes int `json:"scrollbackBytes,omitempty"`
	// FontSize は画面が字を描く大きさである。この engine は使わない。
	FontSize        int   `json:"fontSize,omitempty"`
	CopyOnSelect    *bool `json:"copyOnSelect,omitempty"`
	RightClickPaste *bool `json:"rightClickPaste,omitempty"`
	// WebGL は nil なら既定の有効、false なら明示的にDOM描画を使う。
	WebGL *bool `json:"webgl,omitempty"`
	// BrowserScrollbackLines はbrowserのxtermが保持する表示行数である。
	// ScrollbackBytesはengineが再接続時に再生するbyte ringで、用途が異なる。
	BrowserScrollbackLines int `json:"browserScrollbackLines,omitempty"`
	// RetainedTerminals は、表示から外れても browser に裏で残すターミナルの数である。
	RetainedTerminals int `json:"retainedTerminals,omitempty"`
	// JISYenBackslashはJIS配列の¥キーをbackslashとしてターミナルへ送る。
	JISYenBackslash bool `json:"jisYenBackslash,omitempty"`
	// ComposerEnterSendsは、スマホの入力欄でEnterを押すと送る。falseなら改行し、送るのは横のボタンである。
	ComposerEnterSends bool `json:"composerEnterSends,omitempty"`
	// ConversationViewは、Claude Codeが動いているターミナルを、初めにどの形で出すか。空ならターミナルだけ、
	// splitならターミナルの右にチャット、conversationならチャットだけ。
	ConversationView string `json:"conversationView,omitempty"`
	// ConversationEnterSendsは、PCのチャットの入力欄でEnterを押すと送るか。nilなら送り、改行はShift+Enterである。
	// falseなら改行し、送るのはShift+Enterである。
	ConversationEnterSends *bool `json:"conversationEnterSends,omitempty"`
	// ConversationAutoLoadEarlierは、チャットを始めの側までさかのぼったとき、前の発言を自動で読み込むか。nilなら読み込む。
	ConversationAutoLoadEarlier *bool `json:"conversationAutoLoadEarlier,omitempty"`
	// ConversationBackgroundは、Claude Codeのチャットの後ろに、ターミナルの背景の画像を出すか。nilなら出す。
	ConversationBackground *bool `json:"conversationBackground,omitempty"`
	// ConversationTintは、チャットで画像の上にかぶせる濃さ（0〜100）。nilなら画面の既定。
	ConversationTint *int `json:"conversationTint,omitempty"`
	// ConversationBackgroundImageは、チャットの後ろに出す画像の名前。空ならターミナルの背景の画像。中身は運ばない。
	ConversationBackgroundImage string `json:"conversationBackgroundImage,omitempty"`
	// ConversationBackgroundColorは、チャットの地の色（#rrggbb、小文字）。空なら画面のテーマの地の色。
	ConversationBackgroundColor string `json:"conversationBackgroundColor,omitempty"`
	// ConversationFontSizeは、チャットの発言の文のフォントサイズ（px）。0なら画面の既定（PCは13、スマホは16）。
	ConversationFontSize int `json:"conversationFontSize,omitempty"`
	// ConversationWidthは、チャットの幅。空なら標準、narrow・wide・fullは狭い・広い・画面いっぱい。
	ConversationWidth string `json:"conversationWidth,omitempty"`
	// ConversationFontは、チャットの発言の文のフォント。空なら画面と同じ、terminalならターミナルと同じ。
	ConversationFont string `json:"conversationFont,omitempty"`
	// ConversationSpacingは、チャットの行間と発言どうしの間。空なら標準、compactは詰める、relaxedはゆったり。
	ConversationSpacing string `json:"conversationSpacing,omitempty"`
	// Ligaturesは、ターミナルの文字をフォントの合字（->、!= など）で描く。falseなら1文字ずつ描く。
	Ligatures bool `json:"ligatures,omitempty"`
	// StatusLineは、プログラムが出すVT320のステータス行を表示するか。nilなら表示する。
	StatusLine *bool `json:"statusLine,omitempty"`
	// CommandMarks、StickyCommand、CommandScrollbarMarksは、シェル統合（OSC 133）のコマンドのマーカー、
	// さかのぼっている出力のコマンドを上に残す見出し、スクロールバーのコマンドのマーカーを出すか。nilなら出す。
	CommandMarks          *bool `json:"commandMarks,omitempty"`
	StickyCommand         *bool `json:"stickyCommand,omitempty"`
	CommandScrollbarMarks *bool `json:"commandScrollbarMarks,omitempty"`
	// ProgramBackgroundは、プログラムが塗った背景色を、ターミナルの余白にも使うか。空なら自動（全画面のプログラムが
	// 画面を塗ったときと、プログラムが背景色を設定したとき）、offは使わない、alwaysは全画面でないときも使う。
	ProgramBackground string `json:"programBackground,omitempty"`
	// TerminalIdentityは、中のプログラムに伝えるターミナルの名前（terminal.IdentitiesのID）。空ならsshcの名前を伝える。
	TerminalIdentity string `json:"terminalIdentity,omitempty"`
	// ProgramBackgroundHeaderは、余白をプログラムの背景色にしているあいだ、PCのターミナルのヘッダーも同じ色にするか。
	// nilなら同じ色にする。
	ProgramBackgroundHeader *bool `json:"programBackgroundHeader,omitempty"`
	// RunningCommandTitleは、前面のプログラムの名前をペイン名に出すか。nilなら出す。
	RunningCommandTitle *bool `json:"runningCommandTitle,omitempty"`
	// PreferGeneratedTitleは、シェルが送った名前より「プログラム ~/フォルダ」を先に出すか。nilなら先に出す。
	PreferGeneratedTitle *bool `json:"preferGeneratedTitle,omitempty"`
	// UndoCloseSecondsは、閉じたセッションと削除を取り消せる秒数。0なら取り消せず、閉じるとすぐ止め、削除の
	// あとに取り消しを出さない。nilなら既定（terminal.DefaultUndoCloseTime）。削除にも使うようになったが、
	// キーの名前は変えない。設定の文書は知らない項目を断るので、変えると同期先の古いsshcが読めなくなる。
	UndoCloseSeconds *int `json:"undoCloseSeconds,omitempty"`
	// RestartProgramsは、セッションを開き直すときに、前のシェルで走っていたClaude Codeを同じ会話で起動し直すかを
	// 選ばせるか。nilなら選ばせる。
	RestartPrograms *bool `json:"restartPrograms,omitempty"`
	// WordSeparatorsは、ダブルクリックで単語を選ぶときに、単語の区切りにする文字。空なら画面の既定（空白と括弧と引用符）。
	WordSeparators string `json:"wordSeparators,omitempty"`
	// ScrollSensitivityは、マウスのホイールで進む量の倍率。0なら1。
	ScrollSensitivity float64 `json:"scrollSensitivity,omitempty"`
	// ScrollOnInputは、入力したときに、スクロールバックの一番下へ戻すか。nilなら戻す。
	ScrollOnInput *bool `json:"scrollOnInput,omitempty"`
	// MacOptionIsMetaは、macOSのOptionキーをMetaとして送る。falseなら、Optionは文字を変える。
	MacOptionIsMeta bool `json:"macOptionIsMeta,omitempty"`
	// AltClickMovesCursorは、Altを押したままのクリックで、プロンプトのカーソルをその位置へ動かすか。nilなら動かす。
	AltClickMovesCursor *bool `json:"altClickMovesCursor,omitempty"`
	// Scrollbarは、スクロールバーを表示するか。nilなら表示する。
	Scrollbar *bool `json:"scrollbar,omitempty"`
	// SmoothScrollは、マウスのホイールで、なめらかにスクロールする。
	SmoothScroll bool `json:"smoothScroll,omitempty"`
	// InactivePaneOpacityは、分割したとき、フォーカスの無いペインの不透明度（%）。0なら100（薄くしない）。
	InactivePaneOpacity int `json:"inactivePaneOpacity,omitempty"`
	// LocalShellProfileは検出済みprofileの安定IDであり、command文字列ではない。
	LocalShellProfile string `json:"localShellProfile,omitempty"`
	// StartDirectory は、ローカルシェルが始まる場所である。
	StartDirectory string `json:"startDirectory,omitempty"`
	// Appearance は、どの接続にも選ばれていないときの見た目である。
	Appearance *TerminalAppearance `json:"appearance,omitempty"`
}

// Metadata は~/.ssh/sshc/metadata.json の全体である。
//
// 設定は、どのマシンでも同じ値の全体の設定（Settings）と、マシンごとに選ぶプリセット
// （Presets）に分かれる。どのマシンがどのプリセットを使うかは、マシンごとのファイル
// （machine_settings.go）にあり、ここには無い。
type Metadata struct {
	ShortcutPresets []ShortcutPreset `json:"shortcutPresets,omitempty"`
	// KeyBarPresets は、スマホのキーバーの並びの一覧である。
	KeyBarPresets []KeyBarPreset `json:"keyBarPresets,omitempty"`
	// TerminalPalettes は、ユーザーが作ったターミナルの配色の一覧である。
	TerminalPalettes []TerminalPalette `json:"terminalPalettes,omitempty"`
	SchemaVersion    int               `json:"schemaVersion"`
	GroupsFile       string            `json:"groupsFile,omitempty"`
	// Settings は全体の設定である。
	Settings *GlobalSettings `json:"settings,omitempty"`
	// Presets はプリセットの一覧である。先頭は必ず標準のプリセット（DefaultPresetID）で、
	// DecodeMetadata と NewMetadata が用意する。
	Presets []SettingsPreset `json:"presets"`
	// VPNProfiles は、接続ごとに通せるVPNルートの定義である。シークレットはVaultにあり、
	// ここには無い。
	VPNProfiles []VPNProfile    `json:"vpnProfiles,omitempty"`
	Groups      []GroupMetadata `json:"groups,omitempty"`
	Hosts       []HostMetadata  `json:"hosts,omitempty"`
}

func NewMetadata() Metadata {
	return Metadata{SchemaVersion: MetadataSchemaVersion, GroupsFile: DefaultGroupsFile, Presets: []SettingsPreset{{ID: DefaultPresetID}}}
}

// GroupsPath は設定されたグループファイルを返し、無ければデフォルトに fallback する。
func (metadata Metadata) GroupsPath() string {
	if metadata.GroupsFile == "" {
		return DefaultGroupsFile
	}
	return metadata.GroupsFile
}

func DecodeMetadata(contents []byte) (Metadata, error) {
	if len(strings.TrimSpace(string(contents))) == 0 {
		return NewMetadata(), nil
	}
	var version struct {
		SchemaVersion int `json:"schemaVersion"`
	}
	if err := json.Unmarshal(contents, &version); err != nil {
		return Metadata{}, err
	}
	// 今の schema と、同じ形の schema だけを読む。形の違う前の schema は、ここでは読み替えずに断る。
	if version.SchemaVersion != MetadataSchemaVersion && version.SchemaVersion != sameShapeMetadataSchemaVersion {
		return Metadata{}, ErrMetadataVersion
	}
	var metadata Metadata
	if err := json.Unmarshal(contents, &metadata); err != nil {
		return Metadata{}, err
	}
	metadata.SchemaVersion = MetadataSchemaVersion
	if metadata.GroupsFile == "" {
		metadata.GroupsFile = DefaultGroupsFile
	}
	withoutUnreadableGlobalSettings(&metadata)
	withoutUnreadableShortcutPresets(&metadata)
	withoutUnreadableKeyBarPresets(&metadata)
	withoutUnreadableTerminalPalettes(&metadata)
	withoutUnreadablePresets(&metadata)
	return metadata, nil
}

// EncodeMetadata は metadata を検証し、決定的にシリアライズする。
func EncodeMetadata(metadata Metadata) ([]byte, error) {
	metadata.SchemaVersion = MetadataSchemaVersion
	if metadata.GroupsFile == "" {
		metadata.GroupsFile = DefaultGroupsFile
	}
	if err := ValidateMetadata(metadata); err != nil {
		return nil, err
	}
	sorted := metadata
	sorted.Groups = append([]GroupMetadata(nil), metadata.Groups...)
	sorted.Hosts = append([]HostMetadata(nil), metadata.Hosts...)
	sorted.VPNProfiles = append([]VPNProfile(nil), metadata.VPNProfiles...)
	sort.SliceStable(sorted.VPNProfiles, func(first, second int) bool {
		return sorted.VPNProfiles[first].Name < sorted.VPNProfiles[second].Name
	})
	sort.SliceStable(sorted.Groups, func(first, second int) bool {
		return sorted.Groups[first].Name < sorted.Groups[second].Name
	})
	sort.SliceStable(sorted.Hosts, func(first, second int) bool {
		if sorted.Hosts[first].Identity.Path != sorted.Hosts[second].Identity.Path {
			return sorted.Hosts[first].Identity.Path < sorted.Hosts[second].Identity.Path
		}
		return sorted.Hosts[first].Identity.Alias < sorted.Hosts[second].Identity.Alias
	})
	encoded, err := json.MarshalIndent(sorted, "", "  ")
	if err != nil {
		return nil, err
	}
	return append(encoded, '\n'), nil
}

// ValidateMetadata は設計の不変条件を破る文書を拒否する。
func ValidateMetadata(metadata Metadata) error {
	if err := validateShortcutPresets(metadata.ShortcutPresets); err != nil {
		return err
	}
	if err := validateKeyBarPresets(metadata.KeyBarPresets); err != nil {
		return err
	}
	if err := validateTerminalPalettes(metadata.TerminalPalettes); err != nil {
		return err
	}
	if err := validateGlobalSettings(metadata.Settings); err != nil {
		return err
	}
	if err := validatePresets(metadata.Presets); err != nil {
		return err
	}
	if _, err := checkRelative(metadata.GroupsPath()); err != nil {
		return err
	}
	names := make(map[string]bool, len(metadata.Groups))
	for _, group := range metadata.Groups {
		if names[strings.ToLower(group.Name)] || ValidateGroupName(group.Name) != nil {
			return ErrMetadataGroup
		}
		names[strings.ToLower(group.Name)] = true
		for _, setting := range group.Settings {
			if containsSecretMarker(setting.Keyword) {
				return ErrMetadataSecret
			}
			for _, value := range setting.Values {
				if containsSecretMarker(value) {
					return ErrMetadataSecret
				}
			}
			// ProxyCommand などは行の残りを 1 つの値で持つ。複数の値に分けた形は受け付けない。
			// 空白でつないで書くかどうかで、同じ値から違う行ができるためである。
			if effective.TakesRestOfLine(setting.Keyword) && len(setting.Values) > 1 {
				return fmt.Errorf("%w: %s takes the rest of the line as one value", ErrMetadataGroup, setting.Keyword)
			}
		}
	}
	if err := validateVPNProfiles(metadata.VPNProfiles); err != nil {
		return err
	}
	identities := make(map[HostIdentity]bool, len(metadata.Hosts))
	for _, host := range metadata.Hosts {
		if _, err := checkRelative(host.Identity.Path); err != nil {
			return err
		}
		if identities[host.Identity] {
			return fmt.Errorf("%w: %s %s", ErrMetadataDuplicateHost, host.Identity.Path, host.Identity.Alias)
		}
		identities[host.Identity] = true
		if host.VPN != "" {
			// 名前の形だけを見る。指している先があるかは、接続するときに確かめる。
			// 参照が外れただけで metadata 全体を保存できなくしない。
			if err := vpn.ValidateName(host.VPN); err != nil {
				return fmt.Errorf("%w: %w", ErrMetadataVPN, err)
			}
		}
		if host.Identity.Alias == "" {
			return ErrMetadataPath
		}
		if !remoteos.Valid(host.OS) || !remoteos.Valid(host.DetectedOS) {
			return fmt.Errorf("%w: %s %s", ErrMetadataOS, host.Identity.Path, host.Identity.Alias)
		}
		if host.Encoding != "" {
			canonical, err := textencoding.Parse(host.Encoding)
			if err != nil || string(canonical) != host.Encoding {
				return ErrMetadataEncoding
			}
		}
		if err := validateAppearance(host.Appearance); err != nil {
			return err
		}
		for _, text := range append([]string{host.Colour}, host.Tags...) {
			if containsSecretMarker(text) {
				return ErrMetadataSecret
			}
		}
	}
	return nil
}

// validateEmbeddedTerminal は、埋め込みターミナルの設定が範囲の中かを確かめる。nil は
// 何も設定していないこととして通す。プリセットの中身にも同じ決まりを使う。
func validateEmbeddedTerminal(settings *EmbeddedTerminal) error {
	if settings == nil {
		return nil
	}
	if settings.MaxSessions != 0 &&
		(settings.MaxSessions < terminal.MinMaxSessions || settings.MaxSessions > terminal.MaxMaxSessions) {
		return fmt.Errorf("%w: maxSessions %d", ErrMetadataTerminal, settings.MaxSessions)
	}
	if settings.ScrollbackBytes != 0 &&
		(settings.ScrollbackBytes < terminal.MinScrollback || settings.ScrollbackBytes > terminal.MaxScrollback) {
		return fmt.Errorf("%w: scrollbackBytes %d", ErrMetadataTerminal, settings.ScrollbackBytes)
	}
	if settings.FontSize != 0 &&
		(settings.FontSize < terminal.MinFontSize || settings.FontSize > terminal.MaxFontSize) {
		return fmt.Errorf("%w: fontSize %d", ErrMetadataTerminal, settings.FontSize)
	}
	if settings.BrowserScrollbackLines != 0 &&
		(settings.BrowserScrollbackLines < terminal.MinBrowserScrollbackLines ||
			settings.BrowserScrollbackLines > terminal.MaxBrowserScrollbackLines) {
		return fmt.Errorf("%w: browserScrollbackLines %d", ErrMetadataTerminal, settings.BrowserScrollbackLines)
	}
	if settings.RetainedTerminals != 0 &&
		(settings.RetainedTerminals < terminal.MinRetainedTerminals ||
			settings.RetainedTerminals > terminal.MaxRetainedTerminals) {
		return fmt.Errorf("%w: retainedTerminals %d", ErrMetadataTerminal, settings.RetainedTerminals)
	}
	if err := validateConversationSettings(settings); err != nil {
		return err
	}
	if !slices.Contains([]string{"", "off", "always"}, settings.ProgramBackground) {
		return fmt.Errorf("%w: programBackground", ErrMetadataTerminal)
	}
	if !terminal.KnownIdentity(settings.TerminalIdentity) {
		return fmt.Errorf("%w: terminalIdentity", ErrMetadataTerminal)
	}
	if seconds := settings.UndoCloseSeconds; seconds != nil && !validUndoCloseSeconds(*seconds) {
		return fmt.Errorf("%w: undoCloseSeconds %d", ErrMetadataTerminal, *seconds)
	}
	if len(settings.WordSeparators) > maxWordSeparatorsLength {
		return fmt.Errorf("%w: wordSeparators", ErrMetadataTerminal)
	}
	if sensitivity := settings.ScrollSensitivity; sensitivity != 0 &&
		(sensitivity < minScrollSensitivity || sensitivity > maxScrollSensitivity) {
		return fmt.Errorf("%w: scrollSensitivity %v", ErrMetadataTerminal, sensitivity)
	}
	if opacity := settings.InactivePaneOpacity; opacity != 0 &&
		(opacity < minInactivePaneOpacity || opacity > maxInactivePaneOpacity) {
		return fmt.Errorf("%w: inactivePaneOpacity %d", ErrMetadataTerminal, opacity)
	}
	if settings.LocalShellProfile != "" && !validShellProfileID(settings.LocalShellProfile) {
		return fmt.Errorf("%w: localShellProfile", ErrMetadataTerminal)
	}
	if len(settings.StartDirectory) > maxStartDirectoryLength {
		return fmt.Errorf("%w: startDirectory", ErrMetadataTerminal)
	}
	if err := validateAppearance(settings.Appearance); err != nil {
		return err
	}
	return nil
}

// validateConversationSettings は、Claude Code のチャットの表示と見た目の設定が、画面の選べる値かを確かめる。
func validateConversationSettings(settings *EmbeddedTerminal) error {
	if !slices.Contains([]string{"", "split", "conversation"}, settings.ConversationView) {
		return fmt.Errorf("%w: conversationView", ErrMetadataTerminal)
	}
	if tint := settings.ConversationTint; tint != nil && (*tint < 0 || *tint > maxBackgroundTint) {
		return fmt.Errorf("%w: conversationTint %d", ErrMetadataTerminal, *tint)
	}
	if len(settings.ConversationBackgroundImage) > MaxBackgroundNameLength {
		return fmt.Errorf("%w: conversationBackgroundImage", ErrMetadataTerminal)
	}
	if !isBackgroundColor(settings.ConversationBackgroundColor) {
		return fmt.Errorf("%w: conversationBackgroundColor %q", ErrMetadataTerminal, settings.ConversationBackgroundColor)
	}
	if size := settings.ConversationFontSize; size != 0 && (size < minConversationFontSize || size > maxConversationFontSize) {
		return fmt.Errorf("%w: conversationFontSize %d", ErrMetadataTerminal, size)
	}
	if !slices.Contains([]string{"", "narrow", "wide", "full"}, settings.ConversationWidth) {
		return fmt.Errorf("%w: conversationWidth", ErrMetadataTerminal)
	}
	if !slices.Contains([]string{"", "terminal"}, settings.ConversationFont) {
		return fmt.Errorf("%w: conversationFont", ErrMetadataTerminal)
	}
	if !slices.Contains([]string{"", "compact", "relaxed"}, settings.ConversationSpacing) {
		return fmt.Errorf("%w: conversationSpacing", ErrMetadataTerminal)
	}
	return nil
}

// validUndoCloseSeconds は、閉じたセッションと削除を取り消せる秒数が、オフか選べる範囲の中かを返す。
func validUndoCloseSeconds(seconds int) bool {
	length := time.Duration(seconds) * time.Second
	return seconds == 0 || length >= terminal.MinUndoCloseTime && length <= terminal.MaxUndoCloseTime
}

func validShellProfileID(value string) bool {
	if len(value) > 64 {
		return false
	}
	for _, character := range value {
		if character >= 'a' && character <= 'z' || character >= '0' && character <= '9' || character == '-' {
			continue
		}
		return false
	}
	return value != ""
}

func checkRelative(candidate string) (string, error) {
	if candidate == "" || strings.HasPrefix(candidate, "/") {
		return "", ErrMetadataPath
	}
	cleaned := filepath.ToSlash(filepath.Clean(filepath.FromSlash(candidate)))
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") {
		return "", ErrMetadataPath
	}
	return cleaned, nil
}

func containsSecretMarker(text string) bool {
	for _, marker := range secretMarkers {
		if strings.Contains(text, marker) {
			return true
		}
	}
	return false
}

type MetadataStore struct {
	workspace *storage.Workspace
}

func NewMetadataStore(workspace *storage.Workspace) *MetadataStore {
	return &MetadataStore{workspace: workspace}
}

func (store *MetadataStore) Path() string {
	return filepath.Join(store.workspace.StateDir(), MetadataFileName)
}

func (store *MetadataStore) EnsureDirectory() error {
	return store.workspace.EnsureDirectory(store.workspace.StateDir())
}

// Load は現在の文書と、後の commit が必要とする事前条件を読む。
func (store *MetadataStore) Load() (Metadata, storage.Precondition, error) {
	contents, err := store.workspace.FileSystem().ReadFile(store.Path())
	if errors.Is(err, fs.ErrNotExist) {
		return NewMetadata(), storage.Precondition{}, nil
	}
	if err != nil {
		return Metadata{}, storage.Precondition{}, err
	}
	metadata, err := DecodeMetadata(contents)
	if errors.Is(err, ErrMetadataVersion) {
		// 同期で schema 9 のファイルが届くことがある（まだ更新していないマシンが書いたもの）。
		// 移した形で読み、次の保存で schema 10 として書く（metadata_schema9.go）。
		metadata, err = migrateMetadataFromSchema9IfOld(contents)
	}
	if err != nil {
		return Metadata{}, storage.Precondition{}, err
	}
	return metadata, storage.Precondition{Exists: true, Digest: storage.Digest(contents)}, nil
}

// Change は metadata を storage transaction 用の 1 個のファイル変更に変える。
func (store *MetadataStore) Change(metadata Metadata, precondition storage.Precondition) (storage.Change, error) {
	contents, err := EncodeMetadata(metadata)
	if err != nil {
		return storage.Change{}, err
	}
	return storage.Change{Path: store.Path(), Contents: contents, Precondition: precondition}, nil
}

func ReconcileMetadata(metadata Metadata, present []HostIdentity) (Metadata, []Notice) {
	known := make(map[HostIdentity]bool, len(present))
	for _, identity := range present {
		known[identity] = true
	}
	reconciled := metadata
	reconciled.Hosts = append([]HostMetadata(nil), metadata.Hosts...)
	var notices []Notice
	for index := range reconciled.Hosts {
		host := &reconciled.Hosts[index]
		host.Orphan = !known[host.Identity]
		if !host.Orphan {
			continue
		}
		notices = appendNotice(notices, Notice{
			Code:   NoticeOrphanMetadata,
			Path:   host.Identity.Path,
			Detail: host.Identity.Alias,
		})
	}
	return reconciled, notices
}

func saysNothing(host HostMetadata) bool {
	host.Identity = HostIdentity{}
	host.Orphan = false
	return reflect.DeepEqual(host, HostMetadata{})
}

// hostMetadataIndex は、識別子 identity の entry の位置を返す。無ければ -1 を返す。
func hostMetadataIndex(hosts []HostMetadata, identity HostIdentity) int {
	for index, host := range hosts {
		if host.Identity == identity {
			return index
		}
	}
	return -1
}

// RelocateHostIdentities は、fromPath の entry をすべて toPath へ付け直す。toPath に
// 同じ別名の entry が残っていれば（多くは接続先が消えた orphan）捨てる。残すと同じ
// 識別子の entry が 2 つになる。
func RelocateHostIdentities(metadata Metadata, fromPath, toPath string) Metadata {
	moving := map[string]bool{}
	for _, host := range metadata.Hosts {
		if host.Identity.Path == fromPath {
			moving[host.Identity.Alias] = true
		}
	}
	relocated := metadata
	relocated.Hosts = make([]HostMetadata, 0, len(metadata.Hosts))
	for _, host := range metadata.Hosts {
		switch {
		case host.Identity.Path == fromPath:
			host.Identity.Path = toPath
			host.Orphan = false
		case host.Identity.Path == toPath && moving[host.Identity.Alias]:
			continue
		}
		relocated.Hosts = append(relocated.Hosts, host)
	}
	return relocated
}

// WithoutHosts は、discarded が真を返す接続先の entry を除く。
func WithoutHosts(metadata Metadata, discarded func(HostIdentity) bool) Metadata {
	remaining := metadata
	remaining.Hosts = make([]HostMetadata, 0, len(metadata.Hosts))
	for _, host := range metadata.Hosts {
		if !discarded(host.Identity) {
			remaining.Hosts = append(remaining.Hosts, host)
		}
	}
	return remaining
}

// WithHostsFrom は、returning が真を返す接続先の entry のうち、source にあって metadata に無いものを足す。
// metadata に同じ識別子の entry があれば、いまの entry を残す。
func WithHostsFrom(metadata, source Metadata, returning func(HostIdentity) bool) Metadata {
	completed := metadata
	completed.Hosts = append([]HostMetadata(nil), metadata.Hosts...)
	for _, host := range source.Hosts {
		if !returning(host.Identity) || hostMetadataIndex(completed.Hosts, host.Identity) >= 0 {
			continue
		}
		host.Orphan = false
		completed.Hosts = append(completed.Hosts, host)
	}
	return completed
}

// RenameHostIdentity は、from の entry を to へ付け直す。to に entry が残っていれば
// （接続先が消えた orphan）捨てる。残すと、同じ識別子の entry が 2 つになるか、設定を持たない接続先に、
// 前にその名前だった接続先の VPN などが付く。
func RenameHostIdentity(metadata Metadata, from, to HostIdentity) Metadata {
	renamed := metadata
	renamed.Hosts = make([]HostMetadata, 0, len(metadata.Hosts))
	for _, host := range metadata.Hosts {
		switch {
		case host.Identity == from:
			host.Identity = to
			host.Orphan = false
		case host.Identity == to:
			continue
		}
		renamed.Hosts = append(renamed.Hosts, host)
	}
	return renamed
}
