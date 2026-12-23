import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { drawnSpan, terminalKeyboard } from "./support/terminal";

async function openShell(page: Page) {
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await expect(screen).toContainText(/[$#%>]/, { timeout: 20_000 });
  return screen;
}

async function runInShell(page: Page, command: string) {
  await terminalKeyboard(page).focus();
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
}

// cursorOver は、その位置で見えているポインターの形（一番上の要素の CSS の cursor）である。
function cursorOver(page: Page, point: { x: number; y: number }): Promise<string> {
  return page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, point);
}

test("プログラムがOSC 22で選んだ形にマウスポインターが変わり、リンクの上ではリンクの形のままになる", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  const screen = await openShell(page);
  await runInShell(page, "clear; echo https://pelican.example/; printf '\\033]22;wait\\033\\\\'");
  const link = drawnSpan(page, "https://pelican.example/").last();
  await expect(link).toBeVisible();
  const linkBox = (await link.boundingBox())!;
  const screenBox = (await screen.boundingBox())!;
  const empty = { x: screenBox.x + screenBox.width / 2, y: screenBox.y + screenBox.height * 0.7 };
  await page.mouse.move(empty.x, empty.y);
  await expect.poll(() => cursorOver(page, empty)).toBe("wait");

  const overLink = { x: linkBox.x + linkBox.width / 2, y: linkBox.y + linkBox.height / 2 };
  await page.mouse.move(overLink.x, overLink.y);
  await expect.poll(() => cursorOver(page, overLink)).toBe("pointer");

  await runInShell(page, "printf '\\033]22;\\033\\\\'");
  await page.mouse.move(empty.x, empty.y);
  await expect.poll(() => cursorOver(page, empty)).toBe("text");
});

test("今の文字の色とターミナルの機能の問い合わせに、プログラムが読める答えを返す", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "read is POSIX shell syntax");
  // 答え（DCS … ST）はターミナルへの入力として届く。read は ST の最後の \ で止まり、残りを ESC を除いて表示する。
  await writeFile(join(installation.home, "questions.sh"), [
    String.raw`answer() { IFS= read -r -s -t 5 -d '\' reply; reply=${"$"}{reply//$'\033'/}; printf '%s:%s\n' "$1" "${"$"}{reply#P}"; }`,
    String.raw`printf '\033[48;2;1;2;3m\033P$qm\033\\'; answer style; printf '\033[0m'`,
    String.raw`printf '\033P+q5463\033\\'; answer truecolor`,
    "",
  ].join("\n"));
  await openApplication(page, installation);
  const screen = await openShell(page);
  await runInShell(page, "cd ~ && bash questions.sh");
  await expect(screen).toContainText("style:1$r0;48:2::1:2:3m");
  await expect(screen).toContainText("truecolor:1+r5463");
});
