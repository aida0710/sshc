package application

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"sshc/internal/validate"
)

// SettingsPreset はプリセット、つまり「スマホ」「PC」のように名前を付けて同期し、マシンごとに
// どれを使うか選ぶ設定のまとまりである。何をプリセットに入れるかはユーザーが決めた
// （docs/design.md の「設定の置き場所」）。
type SettingsPreset struct {
	ID string `json:"id"`
	// Name は表示する名前である。標準のプリセットは名前を持たず、画面が「標準」と出す。
	Name          string                `json:"name,omitempty"`
	Appearance    *AppearanceSettings   `json:"appearance,omitempty"`
	Terminal      *EmbeddedTerminal     `json:"terminal,omitempty"`
	FileTransfers *FileTransferSettings `json:"fileTransfers,omitempty"`
	VaultAutoLock *VaultAutoLock        `json:"vaultAutoLock,omitempty"`
	Interface     *InterfaceSettings    `json:"interface,omitempty"`
}

// InterfaceSettings は、画面の操作のうちプリセットに入るものである。エンジンは使わず、画面が読む。
// ドラッグで決める欄の幅と Home の表示形式は、よく変わるのでブラウザに置く（docs/design.md の
// 「設定の置き場所」）。
type InterfaceSettings struct {
	// TouchMode は、ターミナルがタッチをどう扱うか（touch・mouse）である。空は自動で判定する。
	TouchMode string `json:"touchMode,omitempty"`
	// NotificationSound は、通知のときに鳴らす音である。nil は既定の音。
	NotificationSound *NotificationSound `json:"notificationSound,omitempty"`
	// KeepScreenAwake は、ターミナルを表示している間、画面を消さない。
	KeepScreenAwake bool `json:"keepScreenAwake,omitempty"`
	// HideTouchLinkUnderlines は、タッチのターミナルでリンクにいつも引く下線を引かない。既定（false）は引く。
	HideTouchLinkUnderlines bool `json:"hideTouchLinkUnderlines,omitempty"`
	// LocalhostLinkForwarding は、別のマシンのターミナルに出た localhost のリンクを押したときの開き方である。
	// ask は開き方を選ばせ、off はそのまま開く。空は、ポートを転送してから開く。
	LocalhostLinkForwarding string `json:"localhostLinkForwarding,omitempty"`
	// HideSFTPThumbnails は、SFTP の一覧に画像のサムネイルを出さない。既定（false）は出す。作るときは画像を接続先から
	// 読むので、モバイル回線で使うプリセットでは切れるようにしている。
	HideSFTPThumbnails bool `json:"hideSFTPThumbnails,omitempty"`
	// DesktopOptimization は、PC の組み方の画面で、ダブルクリックやドラッグでできる操作のボタンを省くか（PC 向けの表示）
	// である。off は省かない。空は省く。
	DesktopOptimization string `json:"desktopOptimization,omitempty"`
	// ShortcutPreset は、使うショートカットのプリセットの ID である。空は既定の割り当て。
	ShortcutPreset string `json:"shortcutPreset,omitempty"`
	// KeyBarPreset は、スマホで使うキーバーのプリセットの ID である。空は既定の並び。
	KeyBarPreset string `json:"keyBarPreset,omitempty"`
	// JoystickRepeatDelayMilliseconds は、キーバーのジョイスティックを倒し続けたとき、繰り返し始めるまでの
	// 待ちである。0 は画面の既定の値。
	JoystickRepeatDelayMilliseconds int `json:"joystickRepeatDelayMilliseconds,omitempty"`
	// JoystickVerticalRepeatsPerSecond と JoystickHorizontalRepeatsPerSecond は、上下と左右に倒し続けたとき、
	// 1秒に送る矢印の数である。一覧を1つずつ動かす上下と、行の中でカーソルを運ぶ左右では、ほしい速さが違う。
	// 0 は画面の既定の値。
	JoystickVerticalRepeatsPerSecond   int `json:"joystickVerticalRepeatsPerSecond,omitempty"`
	JoystickHorizontalRepeatsPerSecond int `json:"joystickHorizontalRepeatsPerSecond,omitempty"`
	// ReopenKeyboardOnReturn は、スマホでアプリに戻ったとき、離れたときに開いていたキーボードを開き直す。
	// 既定（false）は開き直さない。閉じて離れたキーボードは、どちらでも開かない。
	ReopenKeyboardOnReturn bool `json:"reopenKeyboardOnReturn,omitempty"`
	// OpenKeyboardManually は、スマホでターミナルをタップしてもキーボードを開かず、キーバーのキーボードのボタンで
	// だけ開く。既定（false）はタップで開く。
	OpenKeyboardManually bool `json:"openKeyboardManually,omitempty"`
}

// NotificationSound は、通知のときに鳴らす音の種類と大きさである。
type NotificationSound struct {
	Sound  string `json:"sound"`
	Volume int    `json:"volume"`
}

// DefaultPresetID は標準のプリセットの ID である。標準のプリセットは消せず、名前も持たない。
// 使うプリセットを選んでいないマシンと、選んだプリセットが消えたマシンは、これを使う。
const DefaultPresetID = "default"

// プリセットの上限。api/openapi.yaml の SettingsPreset と Metadata.presets も同じ値を約束する。
const (
	MaxPresets          = 16
	MaxPresetNameLength = 80
)

var (
	ErrPresets = errors.New("invalid presets")
	// ErrSettingsChanged は、画面が読んだあとに、ほかの画面かマシンが同じ設定を変えたことを表す。
	// 画面は読み直してからやり直す。
	ErrSettingsChanged = errors.New("settings changed; reload before saving")
	// ErrUnknownPreset は、無いプリセットを指したことを表す。
	ErrUnknownPreset = errors.New("unknown preset")
)

var (
	touchModes               = map[string]bool{"touch": true, "mouse": true}
	notificationSounds       = map[string]bool{"none": true, "gentle": true, "bell": true, "pulse": true}
	localhostLinkForwardings = map[string]bool{"ask": true, "off": true}
	desktopOptimizations     = map[string]bool{"off": true}
)

// maxNotificationVolume は、通知の音の大きさ（％）の上限である。
const maxNotificationVolume = 100

// namedPresetRules は、標準のプリセットのあとに並ぶ、名前の付いたプリセットの一覧の決まりである。
// 設定のプリセットには読めない部分だけを落とす仕組みが無いので、決まりに合わないプリセットは丸ごと捨てる。
var namedPresetRules = presetLibraryRules[SettingsPreset]{
	limit:    MaxPresets - 1,
	id:       func(preset SettingsPreset) string { return preset.ID },
	valid:    func(preset SettingsPreset) bool { return preset.ID != DefaultPresetID && validatePreset(preset) == nil },
	readable: func(preset SettingsPreset) SettingsPreset { return preset },
}

func validatePresets(presets []SettingsPreset) error {
	if len(presets) == 0 || presets[0].ID != DefaultPresetID {
		return fmt.Errorf("%w: the standard preset comes first", ErrPresets)
	}
	if err := validatePreset(presets[0]); err != nil {
		return err
	}
	if !validPresetLibrary(presets[1:], namedPresetRules) {
		return fmt.Errorf("%w: named presets", ErrPresets)
	}
	return nil
}

// validatePreset は、プリセットの名前と、中身が範囲の中かを確かめる。
func validatePreset(preset SettingsPreset) error {
	if preset.ID == DefaultPresetID {
		if preset.Name != "" {
			return fmt.Errorf("%w: the standard preset has no name", ErrPresets)
		}
	} else if !validPresetLibraryEntry(preset.ID, preset.Name, MaxPresetNameLength) {
		return fmt.Errorf("%w: id or name", ErrPresets)
	}
	if err := validateAppearanceSettings(preset.Appearance); err != nil {
		return err
	}
	if err := validateEmbeddedTerminal(preset.Terminal); err != nil {
		return err
	}
	if err := validateFileTransferSettings(preset.FileTransfers); err != nil {
		return err
	}
	if err := validateVaultAutoLock(preset.VaultAutoLock); err != nil {
		return err
	}
	return validateInterfaceSettings(preset.Interface)
}

// validateFileTransferSettings は、負の数だけを断る。上限は転送キュー（sftp.TransferSettings）が
// 当てるときに丸めるので、ここでは持たない。
func validateFileTransferSettings(settings *FileTransferSettings) error {
	if settings == nil {
		return nil
	}
	if settings.MaxConcurrent < 0 || settings.LargeFileThresholdBytes < 0 || settings.LargeFileParallelism < 0 ||
		settings.LargeFileChunkBytes < 0 || settings.SpeedLimitBytesPerSecond < 0 {
		return fmt.Errorf("%w: file transfers", ErrPresets)
	}
	return nil
}

func validateInterfaceSettings(settings *InterfaceSettings) error {
	if settings == nil {
		return nil
	}
	if settings.TouchMode != "" && !touchModes[settings.TouchMode] {
		return fmt.Errorf("%w: touchMode", ErrPresets)
	}
	if settings.LocalhostLinkForwarding != "" && !localhostLinkForwardings[settings.LocalhostLinkForwarding] {
		return fmt.Errorf("%w: localhostLinkForwarding", ErrPresets)
	}
	if settings.DesktopOptimization != "" && !desktopOptimizations[settings.DesktopOptimization] {
		return fmt.Errorf("%w: desktopOptimization", ErrPresets)
	}
	if sound := settings.NotificationSound; sound != nil &&
		(!notificationSounds[sound.Sound] || sound.Volume < 0 || sound.Volume > maxNotificationVolume) {
		return fmt.Errorf("%w: notificationSound", ErrPresets)
	}
	if settings.ShortcutPreset != "" && !validate.PresetID(settings.ShortcutPreset) {
		return fmt.Errorf("%w: shortcutPreset", ErrPresets)
	}
	if settings.KeyBarPreset != "" && !validate.PresetID(settings.KeyBarPreset) {
		return fmt.Errorf("%w: keyBarPreset", ErrPresets)
	}
	return validateJoystickRepeat(settings)
}

// validateJoystickRepeat は、ジョイスティックの繰り返しの設定が、省略（0）か範囲の中かを確かめる。
func validateJoystickRepeat(settings *InterfaceSettings) error {
	if !omittedOrWithin(settings.JoystickRepeatDelayMilliseconds, validate.MinJoystickRepeatDelayMilliseconds, validate.MaxJoystickRepeatDelayMilliseconds) {
		return fmt.Errorf("%w: joystickRepeatDelayMilliseconds", ErrPresets)
	}
	for _, rate := range []int{settings.JoystickVerticalRepeatsPerSecond, settings.JoystickHorizontalRepeatsPerSecond} {
		if !omittedOrWithin(rate, validate.MinJoystickRepeatsPerSecond, validate.MaxJoystickRepeatsPerSecond) {
			return fmt.Errorf("%w: joystick repeats per second", ErrPresets)
		}
	}
	return nil
}

func omittedOrWithin(value, minimum, maximum int) bool {
	return value == 0 || (value >= minimum && value <= maximum)
}

// withoutUnreadablePresets は、このビルドが使えないプリセットを読み飛ばし、標準のプリセットを
// 先頭に置く。読めない標準のプリセットは既定の値に戻す。残すと、metadata を保存するたびに検証で
// 断られる。
func withoutUnreadablePresets(metadata *Metadata) {
	standard := SettingsPreset{ID: DefaultPresetID}
	for _, preset := range metadata.Presets {
		if preset.ID == DefaultPresetID && validatePreset(preset) == nil {
			standard = preset
		}
	}
	metadata.Presets = append([]SettingsPreset{standard}, readablePresetLibrary(metadata.Presets, namedPresetRules)...)
}

// presetByID は、ID のプリセットを返す。無ければ標準のプリセットを返す。
func presetByID(presets []SettingsPreset, id string) SettingsPreset {
	for _, preset := range presets {
		if preset.ID == id {
			return preset
		}
	}
	for _, preset := range presets {
		if preset.ID == DefaultPresetID {
			return preset
		}
	}
	return SettingsPreset{ID: DefaultPresetID}
}

// SetPresets は、プリセットの一覧をまるごと置き換える。作る・名前を変える・消す・並べ替えるときに
// 使う。base は画面が読んだときの一覧で、そのあとに別の画面やマシンが変えていたら断る。
func (s *Service) SetPresets(base, presets []SettingsPreset) (SaveResult, error) {
	if err := validatePresets(presets); err != nil {
		return SaveResult{}, err
	}
	return s.changeMetadata("settings.presets", func(stored *Metadata) error {
		if !sameSettings(base, stored.Presets) {
			return ErrSettingsChanged
		}
		stored.Presets = presets
		return nil
	})
}

// SetPreset は、1つのプリセットの中身を置き換える。base はそのプリセットを画面が読んだときの値で、
// 一覧のほかのプリセットが変わっていても断らない。ID と名前は SetPresets で変える。
func (s *Service) SetPreset(base, preset SettingsPreset) (SaveResult, error) {
	if err := validatePreset(preset); err != nil {
		return SaveResult{}, err
	}
	return s.changeMetadata("settings.preset", func(stored *Metadata) error {
		index := slices.IndexFunc(stored.Presets, func(candidate SettingsPreset) bool { return candidate.ID == preset.ID })
		if index < 0 {
			return ErrUnknownPreset
		}
		if base.ID != preset.ID || preset.Name != stored.Presets[index].Name || !sameSettings(base, stored.Presets[index]) {
			return ErrSettingsChanged
		}
		if err := s.checkStartDirectoryChange(stored.Presets[index], preset); err != nil {
			return err
		}
		stored.Presets[index] = preset
		return nil
	})
}

// sameSettings は、2つの設定が同じ値かを返す。画面が読んで送り返した値と、ディスクから
// 読み直した値は、どちらも JSON から作った値なので、保存する形（JSON）で比べれば揃う。
func sameSettings[T any](first, second T) bool {
	firstJSON, firstErr := json.Marshal(first)
	secondJSON, secondErr := json.Marshal(second)
	return firstErr == nil && secondErr == nil && string(firstJSON) == string(secondJSON)
}
