import { useTranslate } from "../i18n/context";
import { useEffect, useRef, useState } from "react";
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
import { keyBarKeyGap } from "../keybar/keyBarStyles";
import { playHaptic } from "../android/haptics";

const keyShape =
  `h-11 min-w-0 rounded-inset font-mono text-xs active:bg-select-fill ${keyBarKeyGap}`;
// The row always shown: the keys share the width, each at least 39px, and past that the row scrolls sideways. 39px is
// the most that shows all ten keys of the default row on a phone 412px wide (1080 pixels at 420dpi); the 44px of a
// place to press elsewhere would hide a key there, and these are what a person reaches for while a program waits.
// The key cut off at the edge of a narrower phone shows there is more, so the row needs no scrollbar.
const keyRowColumns = "grid min-w-0 flex-1 grid-flow-col auto-cols-[minmax(2.4375rem,1fr)] overflow-x-auto [scrollbar-width:none]";
// 「…」 stays at the end of the row, where a row that scrolls cannot take it out of sight.
const moreKeyWidth = "w-[2.4375rem] shrink-0";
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
      return <DirectInputButton key={key.key} on={directInput} onTap={() => { onDirectInput(); setMoreOpen(false); }} />;
    }
    return <BarKeyButton key={key.key ?? `custom-${index}`} barKey={key} onPress={press} />;
  };

  return (
    <div ref={root} aria-label={t("terminal.keyBar")} className="relative shrink-0 px-2.5 pb-2 pt-2.5">
      <div className="flex">
        {/* The row scrolls sideways inside its own box, so the keys behind 「…」 can open above it unclipped. */}
        <div className={keyRowColumns}>
          {layout.keys.map((key, index) => keyButton(key, index, { inMore: false, onModifier: onTap }))}
        </div>
        {layout.moreKeys.length === 0 ? null : (
          <button
            type="button"
            data-touch-compact
            aria-label={t("terminal.extraKeys")}
            title={t("terminal.extraKeys")}
            aria-expanded={moreOpen}
            onPointerDown={pressKeyDown}
            onMouseDown={keepKeyboardAsIs}
            onClick={() => setMoreOpen((current) => !current)}
            className={`relative ${keyShape} ${moreKeyWidth} ${moreOpen ? pressedKey : modifierKeyColors(latchBehindMore)}`}
          >
            {heldBehindMore === undefined ? <Icon name="moreHorizontal" className="mx-auto size-4" /> : <KeyFace barKey={{ key: heldBehindMore }} iconClassName="size-4" />}
            <ModifierLockLine locked={!moreOpen && latchBehindMore === "locked"} />
          </button>
        )}
        {onShowKeyboard === undefined ? null : <KeyboardButton onShow={onShowKeyboard} />}
      </div>
      {moreOpen ? (
        <div className="absolute inset-x-1 bottom-full z-30 mb-1 grid grid-cols-6 gap-y-1 rounded-lg border border-line bg-toolbar p-1 shadow-float">
          {layout.moreKeys.map((key, index) => keyButton(key, index, { inMore: true, onModifier: tapModifierBehindMore }))}
        </div>
      ) : null}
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
      className={`${keyShape} ${moreKeyWidth} ${idleKey}`}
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
      <KeyFace barKey={barKey} iconClassName="size-[15px]" />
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

// DirectInputButton は打つ先を切り替える。ターミナルへそのまま打っているあいだは、さし色の地にする。
function DirectInputButton({ on, onTap }: { on: boolean; onTap: () => void }) {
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
      className={`${keyShape} ${on ? directInputOn : idleKey}`}
    >
      <KeyFace barKey={{ key: "DirectInput" }} iconClassName="size-[15px]" />
    </button>
  );
}

// BarKeyButton is a key that sends something when tapped: a named key or a key the person made.
function BarKeyButton({ barKey, onPress }: { barKey: KeyBarKey; onPress: (key: KeyBarKey) => void }) {
  const t = useTranslate();
  return (
    <button
      type="button"
      data-touch-compact
      aria-label={spokenKeyName(t, barKey)}
      onPointerDown={pressKeyDown}
      onMouseDown={keepKeyboardAsIs}
      onClick={() => onPress(barKey)}
      className={`${keyShape} ${idleKey} truncate px-0.5`}
    >
      <KeyFace barKey={barKey} iconClassName="size-[15px]" />
    </button>
  );
}
