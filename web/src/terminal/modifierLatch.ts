// ModifierLatch は、スマホのキーバーの修飾キー（Ctrl・Alt・Shift）の押さえ方である。1回たたくと次の1キーにだけ
// 効き、すぐにもう1回たたくと、もう1回たたくまで効き続ける（ロック）。Ctrl のキーを続けて打つときに使う。
export type ModifierLatch = "off" | "once" | "locked";
export type ModifierName = "ctrl" | "alt" | "shift";
export type Modifiers = Record<ModifierName, ModifierLatch>;

export const modifierNames: readonly ModifierName[] = ["ctrl", "alt", "shift"];

// Android のダブルタップ（ViewConfiguration.DOUBLE_TAP_TIMEOUT）と同じ間にする。2回目のたたき方が、スマホの
// ほかの所と同じ速さで済む。
export const modifierDoubleTapMilliseconds = 300;

export const releasedModifiers: Modifiers = { ctrl: "off", alt: "off", shift: "off" };

export function tapModifier(current: ModifierLatch, millisecondsSincePreviousTap: number): ModifierLatch {
  switch (current) {
    case "off":
      return "once";
    case "once":
      return millisecondsSincePreviousTap <= modifierDoubleTapMilliseconds ? "locked" : "off";
    case "locked":
      return "off";
  }
}

export function isModifierHeld(latch: ModifierLatch): boolean {
  return latch !== "off";
}

// releaseAfterKey は、1キーのために押さえていた修飾を外す。ロックしたものは残す。
export function releaseAfterKey(modifiers: Modifiers): Modifiers {
  const released = { ...modifiers };
  for (const name of modifierNames) {
    if (released[name] === "once") released[name] = "off";
  }
  return released;
}
