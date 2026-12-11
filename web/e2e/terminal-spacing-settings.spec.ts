import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { standardPresetMetadata } from "./support/settings";
import { drawnRowHeight, terminalPadding, terminalScrollbarWidth } from "./support/terminal";

// 行の高さの設定を確かめるフォントサイズ。行の高さは、少なくともフォントサイズに倍率を掛けた高さになる。
const fontSize = 14;

async function openShell(page: Parameters<typeof openApplication>[0], installation: Parameters<typeof openApplication>[1]) {
  await openApplication(page, installation);
  await openLocalShell(page);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/, { timeout: 20_000 });
}

test("設定が無ければ、余白は8pxで、スクロールバーを出す", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { fontSize } }));
  await openShell(page, installation);

  expect(await terminalPadding(page)).toBe(8);
  expect(await terminalScrollbarWidth(page)).toBeGreaterThan(0);
  expect(await drawnRowHeight(page)).toBeLessThan(fontSize * 1.5);
});

test("プリセットの行の高さ・余白・スクロールバーの設定で、ターミナルを描く", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { fontSize, scrollbar: false, appearance: { lineHeight: 1.5, padding: 24 } } }));
  await openShell(page, installation);

  expect(await terminalPadding(page)).toBe(24);
  expect(await terminalScrollbarWidth(page)).toBe(0);
  expect(await drawnRowHeight(page)).toBeGreaterThanOrEqual(fontSize * 1.5);
});
