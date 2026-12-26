import { describe, expect, it } from "vitest";
import keySequences from "../../../internal/terminal/testdata/key-sequences.json";
import { keyBarKeys } from "../rules/keyBar.generated";
import { keyBarInput, type KeyBarKeyName } from "./keySequences";

// pressedKey は、「Ctrl+Shift+ArrowUp」のような名前を、キーバーのキーと押さえた修飾に分ける。「Ctrl+C」のように
// 修飾まで含めて1つのキーになっているものは、そのキーにする。
function pressedKey(name: string) {
  const modifiers = { ctrl: false, alt: false, shift: false };
  const parts = name.split("+");
  while (parts.length > 1 && !(keyBarKeys as readonly string[]).includes(parts.join("+"))) {
    const modifier = parts.shift()?.toLowerCase();
    if (modifier === "ctrl" || modifier === "alt" || modifier === "shift") modifiers[modifier] = true;
  }
  return { key: { key: parts.join("+") as KeyBarKeyName }, modifiers };
}

describe("キーバーのキー", () => {
  it.each(keySequences.examples)("$key は、sshc terminal press と同じ列を送る", ({ key: name, applicationCursorKeys, sequence }) => {
    const { key, modifiers } = pressedKey(name);
    expect(keyBarInput(key, modifiers, { applicationCursorKeys })).toBe(sequence);
  });
});
