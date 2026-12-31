import type { MessageKey } from "../i18n/messages";
import type { SettingsPage } from "./settingsRoute";

// SettingsItem は、設定の画面の1項目を検索と URL で指すための索引の1行である。
// id は、URL（/settings/terminal?setting=font-size）と、画面の行の data-setting に使う。
// group は、ページの中のまとまりの見出し（Terminal ではタブの名前）。検索の結果に、どこにあるかとして出す。
// terms は、画面に出さない検索の語。名前に無い言い方（「大きく」「zoom」など）を、日本語と英語で書く。名前そのものは、
// 両方の言語の画面の文から検索に入れるので、ここには書かない。
export type SettingsItem = {
  id: string;
  page: SettingsPage;
  group?: MessageKey;
  label: MessageKey;
  terms: string;
};

// settingsPageTerms は、ページそのものを検索で探すための、画面に出さない語。ページの名前はどの言語でも英語のままなので、
// 日本語の言い方をここに書く。
export const settingsPageTerms: Record<SettingsPage, string> = {
  Appearance: "外観 見た目 テーマ look theme",
  Terminal: "ターミナル 表示 コンソール console display",
  Shortcuts: "キーボードショートカット キー 割り当て キーボード key binding hotkey",
  KeyBar: "キーバー キー ボタン スマホ キーボード phone keyboard buttons",
  Notifications: "通知 お知らせ 音 alert sound",
  Sessions: "セッション 保持 復元 session keep restore",
  SFTP: "ファイル 転送 file transfer",
  Vault: "保管庫 マスターパスワード ロック master password lock",
  General: "全般 一般",
  Machines: "マシン 同期 machine sync",
  Connections: "接続中 開いている接続 切断 disconnect close",
};

// settingsItems は、検索で探せる設定の項目。並びは、ページの中で上から出る順。チェックボックスだけの項目も、
// 探して開けるように入れる。
export const settingsItems: readonly SettingsItem[] = [
  // Appearance
  { id: "theme", page: "Appearance", label: "appearance.theme", terms: "ダーク ライト 明るい 暗い 外観 見た目 dark light mode appearance look" },
  { id: "interface-font", page: "Appearance", label: "appearance.font", terms: "字体 書体 文字 ダウンロード typeface text family download" },
  { id: "accent", page: "Appearance", label: "appearance.accent", terms: "色 アクセント 強調 ハイライト colour color highlight tint" },
  { id: "remote-session-color", page: "Appearance", label: "appearance.remoteSessionColor", terms: "枠 色 リモート 接続先 border frame colour color remote" },
  { id: "remote-session-indicator", page: "Appearance", label: "runTarget.indicator", terms: "枠 ラベル リモート 表示 border label frame remote badge" },

  // Terminal: 表示
  { id: "font-size", page: "Terminal", group: "terminal.settingsGroupLook", label: "terminal.fontSizeLabel", terms: "文字 字 大きく 小さく 大きさ ズーム 拡大 縮小 サイズ text bigger smaller zoom scale size" },
  { id: "palette", page: "Terminal", group: "terminal.settingsGroupLook", label: "terminal.paletteLabel", terms: "色 カラー テーマ 配色 colour color theme scheme ansi" },
  { id: "light-palette", page: "Terminal", group: "terminal.settingsGroupLook", label: "terminal.lightPaletteLabel", terms: "ライト ダーク テーマ 配色 色 切り替え light dark theme colour color scheme" },
  { id: "custom-palettes", page: "Terminal", group: "terminal.settingsGroupLook", label: "terminal.customPalettesLabel", terms: "配色 自作 作る 取り込む 読み込む インポート 色 テーマ custom palette colour color scheme theme import itermcolors windows terminal ghostty kitty" },
  { id: "font", page: "Terminal", group: "terminal.settingsGroupLook", label: "terminal.fontLabel", terms: "字体 書体 文字 等幅 名前 インストール typeface monospace text family name installed" },
  { id: "background-image", page: "Terminal", group: "terminal.settingsGroupLook", label: "terminal.backgroundLabel", terms: "壁紙 画像 写真 背景 wallpaper picture photo image" },
  { id: "background-fit", page: "Terminal", group: "terminal.settingsGroupLook", label: "terminal.backgroundFitLabel", terms: "背景 画像 壁紙 配置 位置 並べる 引き伸ばす 収める background image wallpaper fit position tile stretch contain" },
  { id: "background-color", page: "Terminal", group: "terminal.settingsGroupLook", label: "terminal.backgroundColorLabel", terms: "地 色 背景 黒 colour color background" },
  { id: "program-background", page: "Terminal", group: "terminal.settingsGroupLook", label: "terminal.programBackgroundLabel", terms: "vim helix 余白 ヘッダー 塗る 色 背景 osc 11 padding header fill colour color background" },

  { id: "selection-background", page: "Terminal", group: "terminal.settingsGroupLook", label: "terminal.selectionBackgroundLabel", terms: "選択 範囲 ハイライト 色 selection highlight colour color" },
  { id: "selection-foreground", page: "Terminal", group: "terminal.settingsGroupLook", label: "terminal.selectionForegroundLabel", terms: "選択 範囲 文字 色 selection text colour color" },
  { id: "padding", page: "Terminal", group: "terminal.settingsGroupLook", label: "terminal.paddingLabel", terms: "余白 マージン 隙間 端 padding margin gap" },
  { id: "inactive-pane-opacity", page: "Terminal", group: "terminal.settingsGroupLook", label: "terminal.inactivePaneOpacityLabel", terms: "分割 ペイン 薄く 暗く フォーカス split pane dim fade unfocused inactive" },

  // Terminal: 文字とカーソル
  { id: "font-weight", page: "Terminal", group: "terminal.settingsGroupText", label: "terminal.fontWeightLabel", terms: "太さ 太字 細字 ボールド ウェイト weight bold thin light" },
  { id: "bold-in-bright-colors", page: "Terminal", group: "terminal.settingsGroupText", label: "terminal.boldInBrightColorsLabel", terms: "太字 ボールド 明るい 色 bold bright intense colour color" },
  { id: "minimum-contrast", page: "Terminal", group: "terminal.settingsGroupText", label: "terminal.minimumContrastLabel", terms: "コントラスト 読みにくい 見えない 薄い contrast readable dim" },
  { id: "line-height", page: "Terminal", group: "terminal.settingsGroupText", label: "terminal.lineHeightLabel", terms: "行間 行の高さ 詰める 広げる line height spacing" },
  { id: "letter-spacing", page: "Terminal", group: "terminal.settingsGroupText", label: "terminal.letterSpacingLabel", terms: "字間 文字の間隔 詰める 広げる letter spacing tracking" },
  { id: "cursor-style", page: "Terminal", group: "terminal.settingsGroupText", label: "terminal.cursorStyleLabel", terms: "カーソル 形 ブロック バー 縦線 下線 点滅 cursor shape block bar beam underline blink caret" },
  { id: "cursor-width", page: "Terminal", group: "terminal.settingsGroupText", label: "terminal.cursorWidthLabel", terms: "カーソル バー 太さ 幅 cursor bar width thickness" },
  { id: "cursor-inactive-style", page: "Terminal", group: "terminal.settingsGroupText", label: "terminal.cursorInactiveStyleLabel", terms: "カーソル フォーカス 非アクティブ 枠 cursor unfocused inactive outline hollow" },
  { id: "cursor-color", page: "Terminal", group: "terminal.settingsGroupText", label: "terminal.cursorColorLabel", terms: "カーソル 色 cursor colour color caret" },

  // Terminal: 操作
  { id: "copy-on-select", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.copyOnSelectLabel", terms: "コピー 選択 クリップボード copy select clipboard" },
  { id: "right-click-paste", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.rightClickPasteLabel", terms: "貼り付け 右クリック ペースト paste right click mouse" },
  { id: "jis-yen-backslash", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.jisYenBackslashLabel", terms: "円 バックスラッシュ キーボード 日本語 yen backslash keyboard japanese" },
  { id: "composer-enter-sends", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.composerEnterSendsLabel", terms: "エンター 改行 送信 入力欄 スマホ enter newline send phone" },
  { id: "webgl", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.webglLabel", terms: "描画 GPU 速さ 重い rendering gpu performance slow" },
  { id: "ligatures", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.ligaturesLabel", terms: "リガチャ 合字 フォント ligature font" },
  { id: "status-line", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.statusLineLabel", terms: "ステータス 下の行 状態 status bar" },
  { id: "command-marks", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.commandMarksLabel", terms: "コマンド 印 マーク 終了コード command marker exit code" },
  { id: "sticky-command", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.stickyCommandLabel", terms: "コマンド 固定 上 見出し command sticky header pin" },
  { id: "command-scrollbar-marks", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.commandScrollbarMarksLabel", terms: "スクロールバー コマンド 印 scrollbar command marker" },
  { id: "scrollbar", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.scrollbarLabel", terms: "スクロールバー 隠す 消す scrollbar hide" },
  { id: "smooth-scroll", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.smoothScrollLabel", terms: "スクロール なめらか スムーズ アニメーション ホイール smooth scroll animation wheel" },
  { id: "scroll-on-input", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.scrollOnInputLabel", terms: "スクロール 入力 一番下 最下部 戻る scroll input bottom snap keystroke" },
  { id: "alt-click-moves-cursor", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.altClickMovesCursorLabel", terms: "クリック カーソル 移動 alt option click cursor move prompt" },
  { id: "mac-option-is-meta", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.macOptionIsMetaLabel", terms: "option meta alt mac キーボード オプション メタ keyboard" },
  { id: "word-separators", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.wordSeparatorsLabel", terms: "単語 区切り ダブルクリック 選択 word separator delimiter double click select" },
  { id: "scroll-sensitivity", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.scrollSensitivityLabel", terms: "スクロール 速さ 速度 ホイール マウス scroll speed wheel mouse sensitivity" },
  { id: "terminal-identity", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.identityLabel", terms: "名乗り 名前 種類 画像 通知 claude yazi ghostty kitty iterm2 xtversion term_program identity image notification" },
  { id: "touch-input", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.touchModeLabel", terms: "タッチ 指 マウス スマホ タブレット 下線 リンク パソコン サイドバー 行 タブ 右クリック メニュー ボタン 複製 touch finger mouse tablet underline link desktop sidebar row tab right click menu button duplicate" },
  { id: "localhost-links", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.localhostLinksLabel", terms: "リンク 転送 ポート 開発サーバー ブラウザ link forward port dev server browser" },
  { id: "browser-scrollback", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.browserScrollbackLabel", terms: "スクロールバック 履歴 行数 上限 さかのぼる scrollback history lines limit" },
  { id: "hidden-terminals", page: "Terminal", group: "terminal.settingsGroupOperation", label: "terminal.retainedTerminalsLabel", terms: "保持 裏 バックグラウンド 上限 メモリ hidden background keep limit memory" },

  // Terminal: Claude Code のチャット
  { id: "conversation-view", page: "Terminal", group: "terminal.settingsGroupChat", label: "terminal.conversationViewLabel", terms: "チャット 会話 表示 横並び claude chat conversation view split" },
  { id: "conversation-enter-sends", page: "Terminal", group: "terminal.settingsGroupChat", label: "terminal.conversationEnterSendsLabel", terms: "エンター 改行 送信 シフト claude chat enter shift newline send" },
  { id: "conversation-load-earlier", page: "Terminal", group: "terminal.settingsGroupChat", label: "terminal.conversationAutoLoadEarlierLabel", terms: "さかのぼる 前の発言 読み込む 履歴 claude chat history scroll older" },
  { id: "conversation-background", page: "Terminal", group: "terminal.settingsGroupChat", label: "terminal.conversationBackgroundLabel", terms: "壁紙 画像 背景 claude chat wallpaper picture image" },
  { id: "conversation-background-color", page: "Terminal", group: "terminal.settingsGroupChat", label: "terminal.conversationColorLabel", terms: "地 色 背景 claude chat colour color background" },
  { id: "conversation-font-size", page: "Terminal", group: "terminal.settingsGroupChat", label: "terminal.conversationFontSizeLabel", terms: "文字 字 大きく 小さく 大きさ ズーム claude chat text bigger smaller zoom size" },
  { id: "conversation-width", page: "Terminal", group: "terminal.settingsGroupChat", label: "terminal.conversationWidthLabel", terms: "幅 広く 狭く claude chat width wide narrow" },
  { id: "conversation-font", page: "Terminal", group: "terminal.settingsGroupChat", label: "terminal.conversationFontLabel", terms: "字体 書体 文字 claude chat typeface text" },
  { id: "conversation-spacing", page: "Terminal", group: "terminal.settingsGroupChat", label: "terminal.conversationSpacingLabel", terms: "行間 余白 詰める 間隔 claude chat spacing padding density line height" },

  // Key bar
  { id: "joystick-delay", page: "KeyBar", group: "keyBar.joystickHeading", label: "keyBar.joystickDelay", terms: "ジョイスティック 矢印 繰り返し 待ち時間 joystick arrow repeat delay" },
  { id: "joystick-vertical", page: "KeyBar", group: "keyBar.joystickHeading", label: "keyBar.joystickVertical", terms: "ジョイスティック 矢印 繰り返し 速さ 上下 joystick arrow repeat speed vertical" },
  { id: "joystick-horizontal", page: "KeyBar", group: "keyBar.joystickHeading", label: "keyBar.joystickHorizontal", terms: "ジョイスティック 矢印 繰り返し 速さ 左右 joystick arrow repeat speed horizontal" },

  { id: "reopen-keyboard", page: "KeyBar", group: "keyBar.keyboardHeading", label: "keyBar.reopenKeyboardOnReturn", terms: "キーボード 戻る 開く ソフトウェアキーボード keyboard return reopen ime" },
  { id: "open-keyboard-manually", page: "KeyBar", group: "keyBar.keyboardHeading", label: "keyBar.openKeyboardManually", terms: "キーボード タップ ボタン 開かない keyboard tap button manual ime" },

  // Notifications
  { id: "notification-sound", page: "Notifications", label: "terminal.notificationSound", terms: "音 サウンド 鳴らす 通知 sound chime alert" },
  { id: "notification-volume", page: "Notifications", label: "terminal.notificationVolume", terms: "音量 うるさい 小さく 大きく ボリューム volume loud quiet" },

  // Sessions
  { id: "start-directory", page: "Sessions", group: "terminal.settingsGroupStart", label: "terminal.startLabel", terms: "フォルダ ディレクトリ ホーム 最初 開始 cwd directory folder home start" },
  { id: "local-shell", page: "Sessions", group: "terminal.settingsGroupStart", label: "terminal.localShellProfileLabel", terms: "シェル bash zsh fish powershell pwsh cmd shell" },
  { id: "max-sessions", page: "Sessions", group: "terminal.settingsGroupConnection", label: "terminal.maxSessionsLabel", terms: "セッション 上限 最大 同時 sessions limit maximum" },
  { id: "replay-buffer", page: "Sessions", group: "terminal.settingsGroupConnection", label: "terminal.scrollbackLabel", terms: "再生 バッファ スクロールバック 履歴 replay buffer scrollback history" },
  { id: "undo-close", page: "Sessions", group: "terminal.settingsGroupConnection", label: "terminal.undoCloseLabel", terms: "閉じる 削除 消した 取り消す 戻す 元に戻す 復元 undo close reopen restore delete deleted" },
  { id: "session-title", page: "Sessions", group: "terminal.settingsGroupConnection", label: "terminal.sessionTitleLabel", terms: "名前 タイトル コマンド ペイン プログラム フォルダ title name command pane program folder" },
  { id: "restart-programs", page: "Sessions", group: "terminal.settingsGroupConnection", label: "terminal.restartProgramsLabel", terms: "再開 開き直す 起動し直す claude resume restart reopen" },
  { id: "reconnect", page: "Sessions", group: "settings.sharedConnectionHeading", label: "terminal.reconnectLabel", terms: "再接続 切れた 回数 自動 reconnect retry dropped" },
  { id: "connection-log", page: "Sessions", group: "settings.sharedConnectionHeading", label: "terminal.verbosityLabel", terms: "ログ 詳しく 冗長 ssh -v log verbose debug" },
  { id: "osc52", page: "Sessions", group: "settings.sharedConnectionHeading", label: "settings.osc52Allow", terms: "osc52 osc 52 クリップボード コピー clipboard copy" },
  { id: "session-log", page: "Sessions", group: "settings.sessionLogHeading", label: "settings.sessionLogKeep", terms: "ログ 記録 出力 ファイル log record output file transcript" },

  // SFTP
  { id: "transfer-speed-limit", page: "SFTP", label: "sftp.manager.speedLimit", terms: "速度 帯域 制限 転送 遅く speed bandwidth limit throttle transfer" },
  { id: "transfer-concurrency", page: "SFTP", label: "sftp.manager.concurrency", terms: "同時 並列 転送 parallel concurrent transfer" },
  { id: "split-transfers", page: "SFTP", label: "sftp.manager.split", terms: "分割 チャンク 並列 大きなファイル split chunk parallel large file" },
  { id: "finished-transfers", page: "SFTP", group: "settings.sharedTransfersHeading", label: "sftp.manager.autoClear", terms: "完了 消す 一覧 転送 finished clear transfer list" },
  { id: "transfer-reconnect", page: "SFTP", group: "settings.sharedTransfersHeading", label: "sftp.manager.autoReconnect", terms: "再接続 切れた 再開 自動 転送 reconnect dropped resume transfer" },
  { id: "transfer-reconnect-limit", page: "SFTP", group: "settings.sharedTransfersHeading", label: "sftp.manager.maxReconnectAttempts", terms: "再接続 回数 上限 転送 reconnect attempts limit transfer" },
  { id: "sftp-thumbnails", page: "Appearance", label: "sftp.settingsThumbnailsRow", terms: "サムネイル 画像 プレビュー 小さな絵 thumbnail preview image" },

  // Vault
  { id: "vault-auto-lock", page: "Vault", label: "settings.vaultAutoLockLabel", terms: "ロック 自動 時間 放置 lock auto idle timeout" },

  // General
  { id: "language", page: "General", group: "settings.generalDisplayHeading", label: "settings.languageLabel", terms: "言語 日本語 英語 language japanese english locale" },
  { id: "background-capacity", page: "General", group: "settings.generalBackgroundsHeading", label: "settings.backgroundCapacityLabel", terms: "容量 画像 背景 ライブラリ MiB capacity size library background" },
];

const itemsById = new Map(settingsItems.map((item) => [item.id, item]));

// settingsItemOf は、id の項目。索引に無い id（古いリンク、打ち間違い）は null。
export function settingsItemOf(id: string): SettingsItem | null {
  return itemsById.get(id) ?? null;
}
