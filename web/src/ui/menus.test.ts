import { describe, expect, it } from "vitest";
import { applicationSourceFiles } from "../testing/applicationSources";

// ボタンから開くメニューは、枠を MenuPanel、項目を MenuItems で書く。PC ではボタンの横（AnchoredMenu）、スマホでは
// 下から出るシート（MenuSheet）になる。この検査は、それ以外の所で role="menu" の枠や role="menuitem" などの項目を
// 手で書いた行を見つける（MenuChoiceItem に渡す role は数えない）。外すものは、前の行に menu-exempt と理由を書く。
const exemption = "menu-exempt";
const sharedMenuFiles = ["src/ui/AnchoredMenu.tsx", "src/ui/MenuSheet.tsx", "src/ui/MenuItems.tsx"];
const handWrittenMenuRole = /role=["{]?"?menu(item(checkbox|radio)?)?"/;

function handWrittenMenus(): string[] {
  const allowed = new Set(sharedMenuFiles);
  return applicationSourceFiles()
    .filter((file) => file.name.endsWith(".tsx") && !allowed.has(file.name))
    .flatMap((file) => {
      const lines = file.text.split("\n");
      return lines.flatMap((line, index) =>
        handWrittenMenuRole.test(line) && !line.includes("<MenuChoiceItem") && !(lines[index - 1] ?? "").includes(exemption)
          ? [`${file.name}:${index + 1}`]
          : []);
    });
}

describe("menus opened from a button", () => {
  it("use MenuPanel and MenuItems", () => {
    const offenders = handWrittenMenus();
    expect(offenders, `build these with MenuPanel and MenuItems, or say why not:\n${offenders.join("\n")}`).toEqual([]);
  });
});
