import { isValidShortcutChord } from "../rules/shortcutChord";
import { shortcutActions } from "../rules/shortcuts.generated";
import { isImeComposing } from "../ui/imeComposition";
import { visibleModalDialogs } from "../ui/visibleModalDialogs";

export { shortcutActions };
export type ShortcutAction = (typeof shortcutActions)[number];
export type Bindings = Record<ShortcutAction, string[]>;
// `satisfies` refuses a default for an action the engine does not store and
// a missing default for one it does.
export const defaultBindings = {
  palette: ["Ctrl+K", "Meta+K"],
  terminalSearch: ["Ctrl+F", "Meta+F"],
  copy: ["Ctrl+Shift+C", "Meta+C"],
  paste: ["Ctrl+V", "Meta+V", "Ctrl+Shift+V"],
  // As Ghostty: Ctrl+Shift with the arrows, and Command with them on a Mac.
  previousPrompt: ["Ctrl+Shift+ArrowUp", "Meta+ArrowUp"],
  nextPrompt: ["Ctrl+Shift+ArrowDown", "Meta+ArrowDown"],
  // As Windows Terminal and a browser's page zoom, read only on a terminal. Ctrl+; is the + key of a JIS
  // keyboard, which zooms a page there.
  increaseFontSize: ["Ctrl+=", "Ctrl+;", "Meta+="],
  decreaseFontSize: ["Ctrl+-", "Meta+-"],
  resetFontSize: ["Ctrl+0", "Meta+0"],
  // The keys other terminals use for these (Ctrl+Shift+T, Ctrl+Shift+W, Alt with the arrows) are taken by the
  // browser or by programs in the terminal, so they wait for the user to choose.
  quickCommands: [],
  newSession: [],
  closeSession: [],
  // Ctrl+Shift+T（ほかのターミナルとブラウザの「閉じたタブを開く」）はブラウザが取るので、ユーザーが選ぶまで空ける。
  undoCloseSession: [],
  // 前後のセッションは Alt+Shift と上下の矢印。サイドバーで下に出ている行が次、上に出ている行が前なので、矢印の
  // 向きに動く（ユーザーの判断、2026-12-23）。
  nextSession: ["Alt+Shift+ArrowDown"],
  previousSession: ["Alt+Shift+ArrowUp"],
  // 前後に見ていたセッションは、Ctrl+Alt と左右の矢印。Mac には同じ形の Ctrl+⌘ と矢印も置く。設定の画面とコマンド検索は
  // 並びの先頭を見せるので、矢印を先に置く。
  // - ブラウザの戻る・進む（Alt+←／→、Mac の ⌘[／⌘]）と、入力欄で単語を選ぶ Mac の ⌥⇧←／→ は取らない。
  // - このキーは、ターミナルの中のプログラムへ届かない（Emacs の C-M-矢印、xterm が送る CSI 1;7 の矢印など）。
  // - Alt+[／] は、前からのキーとして残す。Alt+[ は Mac では Option が字を変えて届かない。
  // - Windows の Ctrl+Win と左右の矢印（仮想デスクトップの切り替え）と、Linux のデスクトップが Ctrl+Alt と矢印に
  //   置くワークスペースの切り替えは、OS が先に取る。そのときは残りのキーで移る。
  navigateBack: ["Ctrl+Alt+ArrowLeft", "Ctrl+Meta+ArrowLeft", "Alt+["],
  navigateForward: ["Ctrl+Alt+ArrowRight", "Ctrl+Meta+ArrowRight", "Alt+]"],
  // 次の対応待ちは、前後のセッション（矢印）、前後のリモートセッション（PageUp／PageDown）と同じ Alt+Shift に Home。
  // 状態ごとの並びで、対応待ちがいちばん上にあるため。
  // - 字のキーは、Mac の Option が別の字に変えるので使えない。
  // - Enter、Space、Tab、Esc は、修飾キーが先に離れると、待っている許可の確認にそのまま答えてしまう。Home なら、
  //   入力の位置が動くだけで済む。
  // - ブラウザのホームページの Alt+Home（Windows と Linux）とは、Shift で分かれる。
  nextWaitingSession: ["Alt+Shift+Home"],
  nextPane: [],
  previousPane: [],
  splitRight: [],
  splitBelow: [],
  toggleNavigation: [],
  home: [],
  sftp: [],
  // Slack のワークスペースの前後の Ctrl+Tab や ⌘+Shift+[ は、ブラウザがタブの切り替えに使うので取れない。
  nextRunTarget: ["Alt+Shift+PageDown"],
  previousRunTarget: ["Alt+Shift+PageUp"],
  // Slack のワークスペースと同じ番号（Mac は ⌘、ほかは Ctrl）。Ctrl+3〜8 はターミナルでは制御文字になるが、
  // その番号のリモートセッションが無い間は取らない（appActions）。
  runTarget1: ["Ctrl+1", "Meta+1"],
  runTarget2: ["Ctrl+2", "Meta+2"],
  runTarget3: ["Ctrl+3", "Meta+3"],
  runTarget4: ["Ctrl+4", "Meta+4"],
  runTarget5: ["Ctrl+5", "Meta+5"],
  runTarget6: ["Ctrl+6", "Meta+6"],
  runTarget7: ["Ctrl+7", "Meta+7"],
  runTarget8: ["Ctrl+8", "Meta+8"],
  runTarget9: ["Ctrl+9", "Meta+9"],
} satisfies Bindings;

// shortcutKey names the chord a key press makes, or null when it is not one
// the engine stores. Both sides read the grammar from internal/validate, so a
// recorded chord is never refused on save. A '+' key cannot be told apart from
// the separator, so it never makes a chord.
export function shortcutKey(event: KeyboardEvent): string | null {
  if (isImeComposing(event) || event.getModifierState("AltGraph")) return null;
  if (["Control", "Shift", "Alt", "Meta", "Dead", "Unidentified"].includes(event.key)) return null;
  const key = event.key === " " ? "Space" : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  const chord = [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", event.metaKey && "Meta", key].filter(Boolean).join("+");
  return isValidShortcutChord(chord) ? chord : null;
}

export function matchesShortcut(event: KeyboardEvent, action: ShortcutAction, bindings: Bindings): boolean {
  const key = shortcutKey(event);
  return key !== null && bindings[action].includes(key);
}
export function shortcutsBlocked(event: KeyboardEvent): boolean {
  return event.defaultPrevented || isImeComposing(event) ||
    (event.target instanceof Element && event.target.closest("[data-shortcut-editor]") !== null) ||
    visibleModalDialogs().length > 0;
}
