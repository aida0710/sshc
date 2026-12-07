import { matchesShortcut, shortcutsBlocked, type ShortcutAction } from "./bindings";
import { currentBindings } from "./presets";

// attachShortcuts は、container の中で押されたショートカットのうち、handlers にある操作を実行する。キーは、中の
// 部品（xterm.js の textarea、チャットの入力欄）が受け取る前に読むので、プログラムや欄には届かない。外すための
// 関数を返す。
export function attachShortcuts(
  container: HTMLElement,
  handlers: Partial<Record<ShortcutAction, () => void>>,
): () => void {
  const pressed = (event: KeyboardEvent) => {
    if (shortcutsBlocked(event)) return;
    const bindings = currentBindings();
    const action = (Object.keys(handlers) as ShortcutAction[]).find((name) => matchesShortcut(event, name, bindings));
    if (action === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat || action.endsWith("FontSize")) handlers[action]?.();
  };
  container.addEventListener("keydown", pressed, true);
  return () => container.removeEventListener("keydown", pressed, true);
}
