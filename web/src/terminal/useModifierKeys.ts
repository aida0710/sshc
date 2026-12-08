import { useCallback, useRef, useState } from "react";
import { isModifierHeld, modifierNames, releaseAfterKey, releasedModifiers, tapModifier, type ModifierName, type Modifiers } from "./modifierLatch";
import type { KeyModifiers } from "../keybar/keySequences";

// useModifierKeys は、1つのターミナルのキーバーの Ctrl・Alt・Shift を持つ。takeModifiers はターミナルの入力の
// コールバックから呼ばれ、そのコールバックは描画より長く生きるので、閉じ込めた値ではなく ref から今の状態を読む。
export function useModifierKeys() {
  const [modifiers, setModifiers] = useState<Modifiers>(releasedModifiers);
  const latest = useRef(modifiers);
  latest.current = modifiers;
  const previousTap = useRef<Record<ModifierName, number>>({
    ctrl: Number.NEGATIVE_INFINITY, alt: Number.NEGATIVE_INFINITY, shift: Number.NEGATIVE_INFINITY,
  });

  const tap = useCallback((name: ModifierName) => {
    const now = performance.now();
    const elapsed = now - previousTap.current[name];
    previousTap.current[name] = now;
    setModifiers((current) => ({ ...current, [name]: tapModifier(current[name], elapsed) }));
  }, []);

  // takeModifiers は、送るキーに効く修飾を答え、そのキーのためだけに押さえていた修飾を外す。
  const takeModifiers = useCallback((): KeyModifiers => {
    const current = latest.current;
    if (modifierNames.some((name) => current[name] === "once")) setModifiers(releaseAfterKey);
    return { ctrl: isModifierHeld(current.ctrl), alt: isModifierHeld(current.alt), shift: isModifierHeld(current.shift) };
  }, []);

  return { modifiers, tap, takeModifiers };
}
