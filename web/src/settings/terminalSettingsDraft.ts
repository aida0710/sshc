import { conversationFontSizeRange, conversationLookOf, type ConversationFont, type ConversationSpacing, type ConversationWidth } from "../conversation/conversationLook";
import type { ConversationView } from "../conversation/conversationView";
import type { MessageKey } from "../i18n/messages";
import { appearanceOf } from "../terminal/appearance";
import { maxBrowserScrollbackLines, minBrowserScrollbackLines } from "../terminal/browserScrollback";
import { fontSizeRange } from "../terminal/fontSize";
import { programBackgroundFillOf, storedProgramBackground, type ProgramBackgroundFill } from "../terminal/programBackground";
import { storedTerminalIdentity, terminalIdentityOf, type TerminalIdentity } from "../terminal/terminalIdentity";
import { maxRetainedTerminals, minRetainedTerminals } from "../splitView/retainedSessions";
import { storedLook, terminalLookOf, type TerminalLook } from "../terminal/terminalLook";
import { storedDisplay, terminalDisplayOf, type TerminalDisplay } from "../terminal/terminalDisplay";
import { storedOperation, terminalOperationOf, type TerminalOperation } from "../terminal/terminalOperation";
import type { PresetTerminalSettings } from "./terminalSettings";

const bytesPerKiB = 1024;

// The numbers the engine accepts (terminal.MinScrollback and the limits in internal/application/metadata.go).
// The replay buffer is typed in KiB and stored in bytes.
export const maxSessionsRange = { min: 1, max: 200 } as const;
export const replayBufferKiBRange = { min: 16, max: 4096 } as const;
export const defaultMaxSessions = 50;
export const defaultReplayBufferKiB = 256;

// Every field is kept as the text the user typed; numbers are read once, on
// save, so that a half-typed value never snaps back under the cursor.
export type TerminalDraft = {
  startDirectory: string;
  localShellProfile: string;
  maxSessions: string;
  scrollback: string;
  browserScrollbackLines: string;
  retainedTerminals: string;
  fontSize: string;
  palette: string;
  // lightPalette は、画面のテーマがライトのあいだの配色（themePalette.ts）。空なら palette と同じ。
  lightPalette: string;
  font: string;
  // fontFamily は、名前で書いたフォントの並び。打った文字のまま持ち、保存するときに整える（terminalFontChoice.ts）。
  fontFamily: string;
  background: string;
  tint: number | undefined;
  // backgroundColor は、配色の地の色の代わりに使う色（#rrggbb）。選んでいなければ空。
  backgroundColor: string;
  copyOnSelect: boolean;
  rightClickPaste: boolean;
  webgl: boolean;
  jisYenBackslash: boolean;
  composerEnterSends: boolean;
  // conversationEnterSends は、PC のチャットの入力欄で Enter が送るか。conversationAutoLoadEarlier は、チャットを
  // 始めの側までさかのぼったとき、前の発言を自動で読み込むか。
  conversationEnterSends: boolean;
  conversationAutoLoadEarlier: boolean;
  conversationView: ConversationView;
  conversationBackground: boolean;
  conversationTint: number | undefined;
  // conversationBackgroundImage は、チャットの後ろに出す画像の名前。空ならターミナルの背景の画像。
  conversationBackgroundImage: string;
  // conversationBackgroundColor は、チャットの地の色（#rrggbb）。選んでいなければ空。
  conversationBackgroundColor: string;
  conversationFontSize: string;
  conversationWidth: ConversationWidth;
  conversationFont: ConversationFont;
  conversationSpacing: ConversationSpacing;
  ligatures: boolean;
  statusLine: boolean;
  commandMarks: boolean;
  stickyCommand: boolean;
  commandScrollbarMarks: boolean;
  // programBackground は、プログラムが塗った背景色を余白にも使うか。programBackgroundHeader は、そのあいだ PC の
  // ヘッダーも同じ色にするか。
  programBackground: ProgramBackgroundFill;
  programBackgroundHeader: boolean;
  // terminalIdentity は、中のプログラムに伝えるターミナルの名前。
  terminalIdentity: TerminalIdentity;
  runningCommandTitle: boolean;
  // preferGeneratedTitle は、シェルが送った名前より「プログラム ~/フォルダ」を先に出すか。
  preferGeneratedTitle: boolean;
  // undoCloseSeconds は、閉じたセッションを戻せる秒数。0 はオフ、undefined は既定（sshc エンジンが決める 30 秒）。
  undoCloseSeconds: number | undefined;
  // restartPrograms は、開き直すときに、前のシェルの Claude Code を同じ会話で起動し直すかを選ばせるか。
  restartPrograms: boolean;
  // カーソルと文字の描き方（terminalLook.ts）、マウスとキーボードの振る舞い（terminalOperation.ts）、画面全体の表示
  // （terminalDisplay.ts）も、同じ下書きに持つ。
} & TerminalLook & TerminalOperation & TerminalDisplay;

export function draftOf(settings: PresetTerminalSettings): TerminalDraft {
  const text = (value: number | undefined) => value === undefined ? "" : String(value);
  const conversationLook = conversationLookOf(settings);
  return {
    startDirectory: settings.startDirectory ?? "",
    localShellProfile: settings.localShellProfile ?? "",
    maxSessions: text(settings.maxSessions),
    // A value written by hand may not be whole KiB; it reads as the nearest, and is saved so with the next change.
    scrollback: text(settings.scrollbackBytes === undefined ? undefined : Math.round(settings.scrollbackBytes / bytesPerKiB)),
    browserScrollbackLines: text(settings.browserScrollbackLines),
    retainedTerminals: text(settings.retainedTerminals),
    fontSize: text(settings.fontSize),
    palette: settings.appearance?.palette ?? "",
    lightPalette: settings.appearance?.lightPalette ?? "",
    font: settings.appearance?.font ?? "",
    fontFamily: settings.appearance?.fontFamily ?? "",
    background: settings.appearance?.background ?? "",
    tint: settings.appearance?.backgroundTint,
    backgroundColor: settings.appearance?.backgroundColor ?? "",
    copyOnSelect: settings.copyOnSelect ?? true,
    rightClickPaste: settings.rightClickPaste ?? true,
    webgl: settings.webgl ?? true,
    jisYenBackslash: settings.jisYenBackslash ?? false,
    composerEnterSends: settings.composerEnterSends ?? false,
    conversationEnterSends: settings.conversationEnterSends ?? true,
    conversationAutoLoadEarlier: settings.conversationAutoLoadEarlier ?? true,
    conversationView: settings.conversationView ?? "terminal",
    conversationBackground: settings.conversationBackground ?? true,
    conversationTint: settings.conversationTint,
    conversationBackgroundImage: settings.conversationBackgroundImage ?? "",
    conversationBackgroundColor: settings.conversationBackgroundColor ?? "",
    conversationFontSize: text(conversationLook.fontSize),
    conversationWidth: conversationLook.width,
    conversationFont: conversationLook.font,
    conversationSpacing: conversationLook.spacing,
    ligatures: settings.ligatures ?? false,
    statusLine: settings.statusLine ?? true,
    commandMarks: settings.commandMarks ?? true,
    stickyCommand: settings.stickyCommand ?? true,
    commandScrollbarMarks: settings.commandScrollbarMarks ?? true,
    programBackground: programBackgroundFillOf(settings),
    programBackgroundHeader: settings.programBackgroundHeader ?? true,
    terminalIdentity: terminalIdentityOf(settings),
    runningCommandTitle: settings.runningCommandTitle ?? true,
    preferGeneratedTitle: settings.preferGeneratedTitle ?? true,
    undoCloseSeconds: settings.undoCloseSeconds,
    restartPrograms: settings.restartPrograms ?? true,
    ...terminalLookOf(undefined, settings.appearance),
    ...terminalOperationOf(settings),
    ...terminalDisplayOf(settings),
  };
}

function numberOr(text: string): number | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : Number.NaN;
}

export type TypedNumber = {
  field: "maxSessions" | "scrollback" | "browserScrollbackLines" | "retainedTerminals" | "fontSize" | "conversationFontSize";
  range: { readonly min: number; readonly max: number };
  outOfRange: MessageKey;
};

const typedNumbers: TypedNumber[] = [
  { field: "maxSessions", range: maxSessionsRange, outOfRange: "terminal.maxSessionsOutOfRange" },
  { field: "scrollback", range: replayBufferKiBRange, outOfRange: "terminal.replayBufferOutOfRange" },
  { field: "browserScrollbackLines", range: { min: minBrowserScrollbackLines, max: maxBrowserScrollbackLines }, outOfRange: "terminal.browserScrollbackOutOfRange" },
  { field: "retainedTerminals", range: { min: minRetainedTerminals, max: maxRetainedTerminals }, outOfRange: "terminal.retainedTerminalsOutOfRange" },
  { field: "fontSize", range: fontSizeRange, outOfRange: "terminal.fontSizeOutOfRange" },
  { field: "conversationFontSize", range: conversationFontSizeRange, outOfRange: "terminal.conversationFontSizeOutOfRange" },
];

// unusableNumbers are the typed numbers the engine would refuse, so the page can say which and what it accepts
// before saving. A blank field is the default, and always usable.
export function unusableNumbers(draft: TerminalDraft): TypedNumber[] {
  return typedNumbers.filter(({ field, range }) => {
    const value = numberOr(draft[field]);
    return value !== undefined && (Number.isNaN(value) || value < range.min || value > range.max);
  });
}

// backgroundNameChanged は、ライブラリの画像の名前が previous から next に変わった（消えたなら next は空）とき、
// 下書きのうちその画像を選んでいる欄の直しを返す。ターミナルとチャットは同じライブラリから選ぶので、片方の欄で
// 名前を変えても、もう片方に古い名前を残さない。
export function backgroundNameChanged(draft: TerminalDraft, previous: string, next: string): Partial<TerminalDraft> {
  return {
    ...(draft.background === previous ? { background: next } : {}),
    ...(draft.conversationBackgroundImage === previous ? { conversationBackgroundImage: next } : {}),
  };
}

// Turns the draft back into the preset's terminal settings, leaving out every field
// that still has its default so the stored document says only what changed. The caller has
// checked the numbers with unusableNumbers.
export function settingsOf(draft: TerminalDraft): PresetTerminalSettings {
  const sessions = numberOr(draft.maxSessions);
  const replayBufferKiB = numberOr(draft.scrollback);
  const lines = numberOr(draft.browserScrollbackLines);
  const retained = numberOr(draft.retainedTerminals);
  const size = numberOr(draft.fontSize);
  const conversationSize = numberOr(draft.conversationFontSize);
  const directory = draft.startDirectory.trim();
  const appearance = {
    ...appearanceOf({
      palette: draft.palette, lightPalette: draft.lightPalette, font: draft.font, fontFamily: draft.fontFamily,
      background: draft.background, tint: draft.tint, backgroundColor: draft.backgroundColor,
    }).appearance,
    ...storedLook(draft),
  };
  return {
    ...(directory === "" ? {} : { startDirectory: directory }),
    ...(sessions === undefined ? {} : { maxSessions: sessions }),
    ...(replayBufferKiB === undefined ? {} : { scrollbackBytes: replayBufferKiB * bytesPerKiB }),
    ...(lines === undefined ? {} : { browserScrollbackLines: lines }),
    ...(retained === undefined ? {} : { retainedTerminals: retained }),
    ...(size === undefined ? {} : { fontSize: size }),
    ...(draft.copyOnSelect ? {} : { copyOnSelect: false }),
    ...(draft.rightClickPaste ? {} : { rightClickPaste: false }),
    ...(draft.webgl ? {} : { webgl: false }),
    ...(draft.jisYenBackslash ? { jisYenBackslash: true } : {}),
    ...(draft.composerEnterSends ? { composerEnterSends: true } : {}),
    ...(draft.conversationEnterSends ? {} : { conversationEnterSends: false }),
    ...(draft.conversationAutoLoadEarlier ? {} : { conversationAutoLoadEarlier: false }),
    ...(draft.conversationView === "terminal" ? {} : { conversationView: draft.conversationView }),
    ...(draft.conversationBackground ? {} : { conversationBackground: false }),
    ...(draft.conversationTint === undefined ? {} : { conversationTint: draft.conversationTint }),
    ...(draft.conversationBackgroundImage === "" ? {} : { conversationBackgroundImage: draft.conversationBackgroundImage }),
    ...(draft.conversationBackgroundColor === "" ? {} : { conversationBackgroundColor: draft.conversationBackgroundColor }),
    ...(conversationSize === undefined ? {} : { conversationFontSize: conversationSize }),
    ...(draft.conversationWidth === "standard" ? {} : { conversationWidth: draft.conversationWidth }),
    ...(draft.conversationFont === "screen" ? {} : { conversationFont: draft.conversationFont }),
    ...(draft.conversationSpacing === "standard" ? {} : { conversationSpacing: draft.conversationSpacing }),
    ...(draft.ligatures ? { ligatures: true } : {}),
    ...(draft.statusLine ? {} : { statusLine: false }),
    ...(draft.commandMarks ? {} : { commandMarks: false }),
    ...(draft.stickyCommand ? {} : { stickyCommand: false }),
    ...(draft.commandScrollbarMarks ? {} : { commandScrollbarMarks: false }),
    ...storedProgramBackground(draft.programBackground),
    ...(draft.programBackgroundHeader ? {} : { programBackgroundHeader: false }),
    ...storedTerminalIdentity(draft.terminalIdentity),
    ...(draft.runningCommandTitle ? {} : { runningCommandTitle: false }),
    ...(draft.preferGeneratedTitle ? {} : { preferGeneratedTitle: false }),
    ...(draft.undoCloseSeconds === undefined ? {} : { undoCloseSeconds: draft.undoCloseSeconds }),
    ...(draft.restartPrograms ? {} : { restartPrograms: false }),
    ...(draft.localShellProfile === "" ? {} : { localShellProfile: draft.localShellProfile }),
    ...storedOperation(draft),
    ...storedDisplay(draft),
    ...(Object.keys(appearance).length === 0 ? {} : { appearance }),
  };
}

// defaultTerminalDraft は、プリセットに何も書いていないときの欄。保存する形は既定の値を省くので、空の設定から作れば
// 既定の欄になる。
const defaultTerminalDraft = draftOf({});

// changedFromDefault は、fields のどれかが既定と違うか。
export function changedFromDefault(draft: TerminalDraft, fields: readonly (keyof TerminalDraft)[]): boolean {
  return fields.some((field) => draft[field] !== defaultTerminalDraft[field]);
}

// defaultsOf は、fields を既定に戻す直し。
export function defaultsOf(fields: readonly (keyof TerminalDraft)[]): Partial<TerminalDraft> {
  return Object.fromEntries(fields.map((field) => [field, defaultTerminalDraft[field]]));
}
