import type { Page } from "@playwright/test";
import { expect, masterPassword, openApplication, openLocalShell, test } from "./support/environment";
import { expectPromptShownOnce, startLastRowRedrawingShell } from "./support/lastRowRedrawingShell";
import { watchOpenedSizes } from "./support/openedSize";
import { standardPresetMetadata } from "./support/settings";
import { shownText } from "./support/terminal";
import { holdWebglAddon } from "./support/webglAddon";

// スマホでは、開く前にターミナルの高さが分からない（キーバーと入力欄は、設定と打っている文字で高さが変わる）ので、
// 桁数だけを比べる。行数だけが変わっても、シェルはプロンプトを描き直さない。
//
// ファイル名の .mobile-ux で、スマホの組み方の project（playwright.config.ts の mobile）で動かす。描き方（WebGL と
// DOM）でセルの幅が違うので、このファイルでは WebGL を使えるようにして、DOM のテストは設定で WebGL を切る。
test.use({ launchOptions: { args: [] } });

// longPrompt は、Android のローカルシェルのプロンプトと同じく、縦向きのスマホの幅に収まらない長さのプロンプトである。
const longPrompt = "localhost:/data/data/com.example.pelican/dev/files $ ";

async function openLocalShellOnPhone(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Navigation", exact: true }).first().click();
  await openLocalShell(page);
}

for (const [orientation, viewport] of [["縦", { width: 390, height: 640 }], ["横", { width: 720, height: 390 }]] as const) {
  for (const webgl of [true, false]) {
    test(`${orientation}向きのスマホで、ローカルシェルを、ターミナルが${webgl ? "WebGL" : "DOM"}で描いて測るのと同じ桁数で開く`, async ({ page, installation }) => {
      await page.setViewportSize(viewport);
      await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { webgl } }));
      const { opened, fitted } = watchOpenedSizes(page);
      await openApplication(page, installation);
      await openLocalShellOnPhone(page);
      await expect.poll(() => fitted.length).toBeGreaterThan(0);
      expect(opened.at(-1)?.cols).toBe(fitted[0]!.cols);
    });
  }
}

for (const webgl of [true, false]) {
  test(`スマホで、画面の幅より長いプロンプトも、${webgl ? "WebGL" : "DOM"}で描くターミナルを開いた直後に1度だけ、全部出る`, async ({ page, installation }) => {
    await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { webgl } }));
    await startLastRowRedrawingShell(installation, longPrompt);
    const sizes = watchOpenedSizes(page);
    await openApplication(page, installation);
    await openLocalShellOnPhone(page);
    await expectPromptShownOnce(page, { prompt: longPrompt, sizes });
  });
}

test("スマホで、WebGLの読み込みがシェルの最初の出力より遅れても、プロンプトの右の端の字が欠けない", async ({ page, installation }) => {
  await startLastRowRedrawingShell(installation, longPrompt);
  const loadWebgl = await holdWebglAddon(page);
  const sizes = watchOpenedSizes(page);
  await openApplication(page, installation);
  await openLocalShellOnPhone(page);
  await expect.poll(() => shownText(page)).toContain("files $");
  loadWebgl();
  await expectPromptShownOnce(page, { prompt: longPrompt, sizes });
});

test("スマホで、sshcエンジンを起動し直してから復元したローカルシェルでも、プロンプトが1度だけ、全部出る", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { webgl: false } }));
  await startLastRowRedrawingShell(installation, longPrompt);
  const sizes = watchOpenedSizes(page);
  await openApplication(page, installation);
  await openLocalShellOnPhone(page);
  await expect.poll(() => sizes.fitted.length).toBeGreaterThan(0);

  await installation.restartEngine();
  await page.getByLabel("Master password", { exact: true }).fill(masterPassword);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  const fittedBefore = sizes.fitted.length;
  await page.getByRole("button", { name: "Reopen", exact: true }).click();
  await page.getByRole("button", { name: "Navigation", exact: true }).first().click();
  await page.getByRole("navigation").getByRole("button", { name: /^node/ }).click();
  await expect.poll(() => sizes.fitted.length).toBeGreaterThan(fittedBefore);
  await expectPromptShownOnce(page, { prompt: longPrompt, sizes });
});
