import { useTranslate } from "../i18n/context";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "../ui/icons";
import { isModifierHeld, modifierDoubleTapMilliseconds, type ModifierLatch, type ModifierName, type Modifiers } from "./modifierLatch";
import { KeyBarJoystick } from "./KeyBarJoystick";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { useDismissibleLayer } from "../ui/useDismissibleLayer";
import { isTextEntry, keepKeyboardAsIs } from "../ui/softKeyboard";
import { useSoftKeyboardOpen } from "../ui/useSoftKeyboardOpen";
import type { KeyBarLayout } from "../keybar/keyBarLayout";
import { isModifierKey, type KeyBarKey, type ModifierKeyName } from "../keybar/keySequences";
import { KeyFace, spokenKeyName } from "../keybar/KeyFace";
import { keyBarKeyGap, keyBarKeyWidth } from "../keybar/keyBarStyles";
import { keyColumns, keyColumnStyle, type KeyGrid } from "../keybar/keyColumns";
import { playHaptic } from "../android/haptics";
import { useScrollGoesOn } from "../ui/useScrollGoesOn";
import { useKeyBarFit } from "./useKeyBarFit";

// キーは、行がスクロールしたときにキーの境目で止まるよう、スクロールの止まる所（snap-start）にする。
const keyShape =
  `h-11 ${keyBarKeyWidth} snap-start rounded-inset font-mono text-xs active:bg-select-fill ${keyBarKeyGap}`;
// キーの幅の下限（px）。幅 360px のスマホ（行は左右の余白を除いて 340px）で、既定の段の9個と「…」が全部入る幅である。
// ほかの所の押す所の 44px にすると、そのスマホではキーが隠れる。キーバーのキーは、プログラムが待っているあいだに
// 手を伸ばすものなので、隠さない。幅 412px のスマホでは、行を等しく分けるので、これまでどおり 39px になる。
const keyBarMinimumKeyWidth = 34;
// キーの字の大きさ（px）。keyShape の text-xs。
const keyFontSize = 12;
const alwaysShownGrid: KeyGrid = { minimumColumnWidth: keyBarMinimumKeyWidth, fontSize: keyFontSize };
// 「…」の中は6列に並べる。幅 320px のスマホでは、左右の余白と枠を除いた 302px を6つに分けた幅になる。
const moreKeysGrid: KeyGrid = { minimumColumnWidth: 50, fontSize: keyFontSize };
// いつも出す段の、スクロールする所。1列の幅は useKeyBarFit が測って --key-bar-key-width に置く。測るまでは下限の
// 幅で並ぶ。収まらないときは横にスクロールし、続きがある側の端を薄くする（index.css の .sshc-key-bar-keys）。
// 見えている幅は1列の幅で割り切れるので、行の端で1列のキーが途中で切れない。スクロールバーは出さない。
const keyRowColumns =
  "sshc-key-bar-keys grid min-w-0 flex-1 snap-x snap-mandatory grid-flow-col auto-cols-[var(--key-bar-key-width,minmax(2.125rem,1fr))] overflow-x-auto [scrollbar-width:none]";
// 入力の切り替え・「…」・キーボードのボタンは、スクロールする所の外の、行の端に置く。スクロールしても見えなくならない。
const pinnedKeyWidth = "w-[var(--key-bar-key-width,2.125rem)] shrink-0";
const idleKey = "bg-card text-ink";
const pressedKey = "bg-select-fill text-ink";

// 押さえた修飾キーは、1回だけでもロックでも押したキーの地にする。ロックは下線（ModifierLockLine）を足して見分ける。
function modifierKeyColors(latch: ModifierLatch): string {
  return isModifierHeld(latch) ? pressedKey : idleKey;
}
// ターミナルへそのまま打っているあいだの切り替えのキーは、さし色の地にする。
const directInputOn = "bg-accent text-accent-ink";

const modifierNames = { Control: "ctrl", Alt: "alt", Shift: "shift" } as const satisfies Record<ModifierKeyName, ModifierName>;
// 読み上げで、ロックしたキーの名前に使う。
const modifierSpokenNames: Record<ModifierKeyName, string> = { Control: "Ctrl", Alt: "Alt", Shift: "Shift" };

// KeyRow は、キーが並ぶ所（いつも出す段か「…」の中）と、そこでの修飾キーの押し方である。
type KeyRow = { inMore: boolean; onModifier: (name: ModifierName) => void };

// A key is felt as it goes down, as on the phone's keyboard, and leaves the keyboard as it is (keepKeyboardAsIs).
function pressKeyDown(event: { preventDefault(): void }) {
  keepKeyboardAsIs(event);
  playHaptic("keyPress");
}

// KeyBar is the phone's row of keys above its text box, laid out by the key bar preset in use. The keys after
// 「…」 open above the row.
export function KeyBar({
  layout,
  modifiers,
  directInput,
  onTap,
  onKey,
  onDirectInput,
  onShowKeyboard,
}: {
  layout: KeyBarLayout;
  modifiers: Modifiers;
  // directInput is whether typing goes straight into the terminal (useDirectInput.ts).
  directInput: boolean;
  onTap: (name: ModifierName) => void;
  onKey: (key: KeyBarKey) => void;
  onDirectInput: () => void;
  // onShowKeyboard は、打つ先にフォーカスしてキーボードを開く。ターミナルのタップでキーボードを開かない設定のときだけ
  // 渡し、そのときは行の右の端にキーボードを開閉するボタンを置く。
  onShowKeyboard?: (() => void) | undefined;
}) {
  const t = useTranslate();
  const visible = useMediaQuery(mobileViewportQuery);
  const [moreOpen, setMoreOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const moreCloseTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(moreCloseTimer.current), []);
  useDismissibleLayer({ open: visible && moreOpen, containerRefs: [root], onDismiss: () => setMoreOpen(false) });
  if (!visible) return null;

  const press = (key: KeyBarKey) => {
    onKey(key);
    setMoreOpen(false);
  };
  // A modifier behind 「…」 keeps the keys open for the double tap window, or the second tap that locks it
  // would have nothing to hit.
  const tapModifierBehindMore = (name: ModifierName) => {
    onTap(name);
    window.clearTimeout(moreCloseTimer.current);
    moreCloseTimer.current = window.setTimeout(() => setMoreOpen(false), modifierDoubleTapMilliseconds);
  };
  // 「…」 says which modifier behind it is held, since the key itself is out of sight.
  const heldBehindMore = layout.moreKeys.map((key) => key.key).find((name): name is ModifierKeyName =>
    name !== undefined && isModifierKey(name) && isModifierHeld(modifiers[modifierNames[name]]));
  const latchBehindMore = heldBehindMore === undefined ? "off" : modifiers[modifierNames[heldBehindMore]];
  const keyButton = (key: KeyBarKey, index: number, { inMore, onModifier }: KeyRow) => {
    if (key.key !== undefined && isModifierKey(key.key)) {
      const name = modifierNames[key.key];
      return <ModifierKeyButton key={key.key} barKey={key} name={key.key} latch={modifiers[name]} onTap={() => onModifier(name)} />;
    }
    // 「…」の中のジョイスティックは、指を離すまで「…」を開いたままにする。送るたびに閉じると、倒し続けた
    // 2回目の前に自分が消える。
    if (key.key === "ArrowJoystick") {
      return <KeyBarJoystick key={key.key} keyClassName={`${keyShape} ${idleKey} data-held:bg-select-fill`}
        onArrow={(direction) => onKey({ key: direction })} onRelease={() => { if (inMore) setMoreOpen(false); }} />;
    }
    if (key.key === "DirectInput") {
      // いつも出す段では、行の左の端に置く（KeysAlwaysShown の start）。
      return <DirectInputButton key={key.key} on={directInput} pinned={!inMore} onTap={() => { onDirectInput(); setMoreOpen(false); }} />;
    }
    return <BarKeyButton key={key.key ?? `custom-${index}`} barKey={key} grid={inMore ? moreKeysGrid : alwaysShownGrid} onPress={press} />;
  };

  const rowKeys = layout.keys.map((key, index) => ({ pinned: key.key === "DirectInput", button: keyButton(key, index, { inMore: false, onModifier: onTap }) }));
  const rowKeyColumns = layout.keys.reduce((columns, key) => columns + keyColumns(key, alwaysShownGrid), 0);
  const keyboardButton = onShowKeyboard === undefined ? null : <KeyboardButton onShow={onShowKeyboard} />;
  const moreButton = layout.moreKeys.length === 0 ? null : (
    <button
      type="button"
      data-touch-compact
      aria-label={t("terminal.extraKeys")}
      title={t("terminal.extraKeys")}
      aria-expanded={moreOpen}
      onPointerDown={pressKeyDown}
      onMouseDown={keepKeyboardAsIs}
      onClick={() => setMoreOpen((current) => !current)}
      className={`relative ${keyShape} ${pinnedKeyWidth} ${moreOpen ? pressedKey : modifierKeyColors(latchBehindMore)}`}
    >
      {heldBehindMore === undefined ? <Icon name="moreHorizontal" className="mx-auto size-4" /> : <KeyFace barKey={{ key: heldBehindMore }} iconClassName="size-4" />}
      <ModifierLockLine locked={!moreOpen && latchBehindMore === "locked"} />
    </button>
  );

  return (
    <div ref={root} aria-label={t("terminal.keyBar")} className="relative shrink-0 px-2.5 pb-2 pt-2.5">
      {/* The row scrolls sideways inside its own box, so the keys behind 「…」 can open above it unclipped. */}
      <KeysAlwaysShown
        start={rowKeys.filter((rowKey) => rowKey.pinned).map((rowKey) => rowKey.button)}
        end={<>{moreButton}{keyboardButton}</>}
        columnCount={rowKeyColumns + (moreButton === null ? 0 : 1) + (keyboardButton === null ? 0 : 1)}
      >
        {rowKeys.filter((rowKey) => !rowKey.pinned).map((rowKey) => rowKey.button)}
      </KeysAlwaysShown>
      {moreOpen ? (
        <div className="absolute inset-x-1 bottom-full z-30 mb-1 grid grid-cols-6 gap-y-1 rounded-lg border border-line bg-toolbar p-1 shadow-float">
          {layout.moreKeys.map((key, index) => keyButton(key, index, { inMore: true, onModifier: tapModifierBehindMore }))}
        </div>
      ) : null}
    </div>
  );
}

// KeysAlwaysShown は、いつも出す段である。start と end は行の端に置くキー（入力の切り替え、「…」、キーボードのボタン）で、
// children はそのあいだでスクロールするキー。columnCount は、端のキーも含めて行のキーが使う列の数。1列の幅を、
// 行の幅から決める（useKeyBarFit）。キーバーを出したときに組み立てるので、幅と続きの有無は、出ているあいだだけ測る。
function KeysAlwaysShown({ start, end, columnCount, children }: { start: ReactNode; end: ReactNode; columnCount: number; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const keys = useRef<HTMLDivElement>(null);
  const fit = useKeyBarFit({ row, columnCount, minimumKeyWidth: keyBarMinimumKeyWidth });
  const scrollsBefore = useScrollGoesOn(keys, "left");
  const scrollsAfter = useScrollGoesOn(keys, "right");
  const keyWidth = fit === null ? undefined : { "--key-bar-key-width": `${fit.keyWidth}px` } as CSSProperties;
  return (
    <div ref={row} style={keyWidth} className="flex">
      {start}
      <div ref={keys} data-key-bar-keys="" data-scrolls-before={scrollsBefore ? "" : undefined} data-scrolls-after={scrollsAfter ? "" : undefined} className={keyRowColumns}>
        {children}
      </div>
      {end}
    </div>
  );
}

// KeyboardButton は、キーボードを開くか、開いていれば閉じる。押したときは、ほかのキーと同じくフォーカスを動かさない
// （pressKeyDown）。閉じるときは、フォーカスを外せば Android がキーボードを下げる。
function KeyboardButton({ onShow }: { onShow: () => void }) {
  const t = useTranslate();
  const open = useSoftKeyboardOpen();
  const label = t(open ? "terminal.hideKeyboard" : "terminal.showKeyboard");
  function toggle() {
    if (!open) {
      onShow();
      return;
    }
    const active = document.activeElement;
    if (isTextEntry(active)) active.blur();
  }
  return (
    // icon-button-exempt: キーバーのほかのキーと同じ形（高さ・角・地の色）にそろえる。
    <button
      type="button"
      data-touch-compact
      aria-label={label}
      title={label}
      onPointerDown={pressKeyDown}
      onMouseDown={keepKeyboardAsIs}
      onClick={toggle}
      className={`${keyShape} ${pinnedKeyWidth} ${idleKey}`}
    >
      <Icon name={open ? "keyboardHide" : "keyboardShow"} className="mx-auto size-4" />
    </button>
  );
}

// ModifierKeyButton は Ctrl・Alt・Shift のキーである。押さえているあいだ（1回だけでもロックでも）押した見た目にし、
// ロックしているあいだは下線を引いて「Ctrl（固定中）」と読ませる。
function ModifierKeyButton({ barKey, name, latch, onTap }: { barKey: KeyBarKey; name: ModifierKeyName; latch: ModifierLatch; onTap: () => void }) {
  const t = useTranslate();
  return (
    <button
      type="button"
      data-touch-compact
      aria-pressed={isModifierHeld(latch)}
      aria-label={latch === "locked" ? t("terminal.modifierLocked", { key: modifierSpokenNames[name] }) : spokenKeyName(t, barKey)}
      onPointerDown={pressKeyDown}
      onMouseDown={keepKeyboardAsIs}
      onClick={onTap}
      className={`relative ${keyShape} ${modifierKeyColors(latch)}`}
    >
      <KeyFace barKey={barKey} iconClassName="size-4" />
      <ModifierLockLine locked={latch === "locked"} />
    </button>
  );
}

// ModifierLockLine は、ロックした修飾キーの下の端に引く短い線である。ロックしていないときも置いておき、出入りを
// index.css の .sshc-modifier-lock で動かす。
function ModifierLockLine({ locked }: { locked: boolean }) {
  return (
    <span aria-hidden="true" data-locked={locked ? "" : undefined}
      className="sshc-modifier-lock pointer-events-none absolute bottom-1.5 left-1/2 -ml-2 h-0.5 w-4 rounded-full bg-accent" />
  );
}

// DirectInputButton は打つ先を切り替える。ターミナルへそのまま打っているあいだは、さし色の地にする。pinned は、
// いつも出す段の端に置くか（「…」の中では、並びの升目が幅を決める）。
function DirectInputButton({ on, pinned, onTap }: { on: boolean; pinned: boolean; onTap: () => void }) {
  const t = useTranslate();
  return (
    <button
      type="button"
      data-touch-compact
      aria-pressed={on}
      aria-label={t("keyBar.directInput")}
      title={t("keyBar.directInput")}
      onPointerDown={pressKeyDown}
      onMouseDown={keepKeyboardAsIs}
      onClick={onTap}
      className={`${keyShape} ${pinned ? pinnedKeyWidth : ""} ${on ? directInputOn : idleKey}`}
    >
      <KeyFace barKey={{ key: "DirectInput" }} iconClassName="size-4" />
    </button>
  );
}

// BarKeyButton は、押すと何かを送るキー（用意したキーか、カスタムキー）である。grid は、そのキーを置く並び。
function BarKeyButton({ barKey, grid, onPress }: { barKey: KeyBarKey; grid: KeyGrid; onPress: (key: KeyBarKey) => void }) {
  const t = useTranslate();
  return (
    <button
      type="button"
      data-touch-compact
      aria-label={spokenKeyName(t, barKey)}
      onPointerDown={pressKeyDown}
      onMouseDown={keepKeyboardAsIs}
      onClick={() => onPress(barKey)}
      style={keyColumnStyle(barKey, grid)}
      className={`${keyShape} ${idleKey} truncate`}
    >
      <KeyFace barKey={barKey} iconClassName="size-4" />
    </button>
  );
}
