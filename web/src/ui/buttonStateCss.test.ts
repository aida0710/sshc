import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(__dirname, "..", "index.css"), "utf8");
// 処理を待っているボタンは、フォーカスを保つために disabled にせず、aria-disabled にする（ui/surface.tsx）。
const waiting = String.raw`\[aria-busy="true"\]\[aria-disabled="true"\]`;

// 押せない・押せるの見た目は index.css の決まりで全画面に付くので、決まりそのものを確かめる。
describe("button state CSS", () => {
  it("does not light up a disabled or waiting control when it is hovered or pressed", () => {
    expect(css).toMatch(new RegExp(String.raw`@custom-variant hover \{[\s\S]*?&:hover:where\(:not\(:disabled, ${waiting}\)\)`));
    expect(css).toMatch(new RegExp(String.raw`@custom-variant active \(&:active:where\(:not\(:disabled, ${waiting}\)\)\)`));
  });

  it("fades every disabled button the same way, except one that is working on a press", () => {
    expect(css).toMatch(/:where\(button\):disabled \{\s*cursor: not-allowed;\s*opacity: 0\.5;/);
    expect(css).toMatch(/:where\(button\[aria-busy="true"\]\):is\(:disabled, \[aria-disabled="true"\]\) \{\s*opacity: 1;/);
    expect(css).toMatch(/:where\(button\[aria-disabled="true"\]\) \{\s*opacity: 0\.5;/);
    // 無効の fieldset で止めたボタン（下書きがあるときの Connections の管理など）も薄くする。
    expect(css).not.toMatch(/fieldset:disabled\)[^{]*\{\s*opacity: 1;/);
  });

  it("answers a press on desktop as well as on touch", () => {
    const mobileOnly = css.match(/@media \(max-width: 767px\), \(pointer: coarse\) \{[\s\S]*?\n\}/)?.[0] ?? "";
    expect(mobileOnly).not.toMatch(/:active/);
    // filter は中の absolute の基準を変えて、押した場所からクリックを外すので使わない。
    expect(css).toMatch(new RegExp(String.raw`summary\):not\(:disabled, ${waiting}\)[^{]*:active \{\s*opacity: 0\.85;`));
  });
});
