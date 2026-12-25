import { describe, expect, it } from "vitest";
import { applicationSourceFiles } from "../testing/applicationSources";

// 幅や高さを変える仕切りは、キー操作を resizeFromKeyboard に任せる（2026-12-25、Home と End が効く仕切りと効かない
// 仕切りがあったのをそろえた）。この検査は、フォーカスできる仕切りで、キー操作を自分で書いたファイルを見つける。
describe("dividers that resize", () => {
  it("take their keys from resizeFromKeyboard", () => {
    const dividers = applicationSourceFiles().filter((file) => file.text.includes('role="separator"') && file.text.includes("onKeyDown"));
    const offenders = dividers.filter((file) => !file.text.includes("resizeFromKeyboard(")).map((file) => file.name);

    expect(dividers.length).toBeGreaterThan(0);
    expect(offenders, `move these dividers with resizeFromKeyboard:\n${offenders.join("\n")}`).toEqual([]);
  });
});
