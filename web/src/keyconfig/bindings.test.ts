import { describe, expect, it } from "vitest";
import { maxShortcutKeysPerAction } from "../rules/shortcuts.generated";
import { defaultBindings, matchesShortcut, shortcutActions, type ShortcutAction } from "./bindings";
import { shortcutLabel } from "./shortcutLabel";

// keyDown は、修飾キーを押しながら key を押したときの keydown である。
function keyDown(key: string, modifiers: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent("keydown", { key, ...modifiers });
}

describe("matchesShortcut", () => {
  it("takes neither Ctrl+Space nor Meta+Space, the keys that switch the input source, for a change of the text size", () => {
    const fontSizeActions: ShortcutAction[] = ["increaseFontSize", "decreaseFontSize", "resetFontSize"];
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      const pressed = new KeyboardEvent("keydown", { key: " ", code: "Space", ...modifier });
      for (const action of fontSizeActions) expect(matchesShortcut(pressed, action, defaultBindings)).toBe(false);
    }
  });
});

describe("defaultBindings", () => {
  it("Alt+Shift+↓ で次のセッションへ、Alt+Shift+↑ で前のセッションへ移る", () => {
    expect(matchesShortcut(keyDown("ArrowDown", { altKey: true, shiftKey: true }), "nextSession", defaultBindings)).toBe(true);
    expect(matchesShortcut(keyDown("ArrowUp", { altKey: true, shiftKey: true }), "previousSession", defaultBindings)).toBe(true);
  });

  it("Ctrl+Alt と左右の矢印で、前後に見ていたセッションへ移る。Mac では Ctrl+⌘ と矢印も効く", () => {
    const moves: [ShortcutAction, string][] = [["navigateBack", "ArrowLeft"], ["navigateForward", "ArrowRight"]];
    for (const [action, arrow] of moves) {
      expect(matchesShortcut(keyDown(arrow, { ctrlKey: true, altKey: true }), action, defaultBindings)).toBe(true);
      expect(matchesShortcut(keyDown(arrow, { ctrlKey: true, metaKey: true }), action, defaultBindings)).toBe(true);
    }
  });

  it("Alt+Shift+Home で次の対応待ちのセッションへ移る。Shift の無い Alt+Home（ブラウザのホームページ）は取らない", () => {
    expect(matchesShortcut(keyDown("Home", { altKey: true, shiftKey: true }), "nextWaitingSession", defaultBindings)).toBe(true);
    expect(matchesShortcut(keyDown("Home", { altKey: true }), "nextWaitingSession", defaultBindings)).toBe(false);
  });

  it("前後に見ていたセッションへは、Alt+[／] でも移れる", () => {
    expect(matchesShortcut(keyDown("[", { altKey: true }), "navigateBack", defaultBindings)).toBe(true);
    expect(matchesShortcut(keyDown("]", { altKey: true }), "navigateForward", defaultBindings)).toBe(true);
  });

  it("設定の画面とコマンド検索で最初に見せるキーは、矢印のほうにする", () => {
    expect(shortcutLabel(defaultBindings.nextSession[0]!)).toBe("Alt+Shift+↓");
    expect(shortcutLabel(defaultBindings.previousSession[0]!)).toBe("Alt+Shift+↑");
    expect(shortcutLabel(defaultBindings.navigateBack[0]!)).toBe("Ctrl+Alt+←");
    expect(shortcutLabel(defaultBindings.navigateForward[0]!)).toBe("Ctrl+Alt+→");
  });

  it("どの操作にも置くキーは上限までで、1つのキーを2つの操作に置かない", () => {
    const owners = new Map<string, ShortcutAction>();
    for (const action of shortcutActions) {
      expect(defaultBindings[action].length).toBeLessThanOrEqual(maxShortcutKeysPerAction);
      for (const chord of defaultBindings[action]) {
        expect(owners.get(chord), `${chord} は ${owners.get(chord)} にもある`).toBeUndefined();
        owners.set(chord, action);
      }
    }
  });
});
