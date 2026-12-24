import { clickAndAwait, expect, openApplication, openLocalShell, openSection, test } from "./support/environment";
import { openKeyCreation } from "./support/keys";
import { expectPromptShownOnce, startLastRowRedrawingShell } from "./support/lastRowRedrawingShell";
import { expectOpenedAtFittedSize, watchOpenedSizes } from "./support/openedSize";
import { standardPresetMetadata } from "./support/settings";

// 描き方（WebGL と DOM）で、セルの幅が違う。どちらも本物のブラウザで測るため、このファイルでは WebGL を使えるように
// して、DOM のテストは設定で WebGL を切る。
test.use({ launchOptions: { args: [] }, viewport: { width: 1440, height: 900 } });

for (const webgl of [true, false]) {
  test(`ローカルシェルを、ターミナルが${webgl ? "WebGL" : "DOM"}で描いて測るのと同じ大きさで開く`, async ({ page, installation }) => {
    await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { webgl } }));
    const sizes = watchOpenedSizes(page);
    await openApplication(page, installation);
    await openLocalShell(page);
    await expectOpenedAtFittedSize(sizes);
  });
}

test("選んだフォントと字の間隔と余白でも、ターミナルが測るのと同じ大きさで開く", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: {
    fontSize: 15, scrollbar: false, appearance: { font: "jetbrains-mono", letterSpacing: 1, lineHeight: 1.3, padding: 24 },
  } }));
  const sizes = watchOpenedSizes(page);
  await openApplication(page, installation);
  await openLocalShell(page);
  await expectOpenedAtFittedSize(sizes);
});

test("右に詳細を出している画面から開いても、ターミナルが測るのと同じ大きさで開く", async ({ page, installation }) => {
  const sizes = watchOpenedSizes(page);
  await openApplication(page, installation);
  await openSection(page, "Keys");
  await openKeyCreation(page);
  await page.getByLabel("File name").fill("id_pelican");
  await page.getByLabel(/Create without a passphrase/).check();
  await clickAndAwait(page, "Create key", { path: "/api/v1/keys" });
  await page.getByRole("button", { name: "id_pelican", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Key details" })).toBeVisible();
  await openLocalShell(page);
  await expectOpenedAtFittedSize(sizes);
});

test("セッションの詳細を右に出しているあいだに開いても、ターミナルが測るのと同じ大きさで開く", async ({ page, installation }) => {
  const sizes = watchOpenedSizes(page);
  await openApplication(page, installation);
  await openLocalShell(page);
  await expectOpenedAtFittedSize(sizes);
  const beforeDetails = sizes.fitted.length;
  await page.getByRole("button", { name: "Session details", exact: true }).click();
  await expect.poll(() => sizes.fitted.length).toBeGreaterThan(beforeDetails);
  // ターミナルの画面からも、詳細の列が消えるほかの画面からも、同じ大きさになる。
  for (const section of ["Terminal", "Connections"]) {
    await openSection(page, section);
    const since = sizes.fitted.length;
    await openLocalShell(page);
    await expectOpenedAtFittedSize(sizes, { since });
  }
});

test("分割表示の新しいペインに開くセッションも、そのペインのターミナルが測るのと同じ大きさで開く", async ({ page, installation }) => {
  const sizes = watchOpenedSizes(page);
  await openApplication(page, installation);
  await openLocalShell(page);
  await expectOpenedAtFittedSize(sizes);
  const since = sizes.fitted.length;
  await page.getByRole("button", { name: "More terminal actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Show in split view on the right", exact: true }).click();
  await page.getByRole("dialog", { name: "New session on the right" }).getByRole("button", { name: /^Duplicate session, / }).click();
  // 同じ幅に分けるので、狭くなった左のペインも、新しい右のペインと同じ大きさを送る。
  await expectOpenedAtFittedSize(sizes, { since, terminals: 2 });
});

for (const webgl of [true, false]) {
  test(`画面の幅より長いプロンプトも、${webgl ? "WebGL" : "DOM"}で描くターミナルを開いた直後に1度だけ、全部出る`, async ({ page, installation }) => {
    await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { webgl } }));
    const prompt = `pelican:/${"folder/".repeat(40)}files $ `;
    await startLastRowRedrawingShell(installation, prompt);
    const sizes = watchOpenedSizes(page);
    await openApplication(page, installation);
    await openLocalShell(page);
    await expectPromptShownOnce(page, { prompt, sizes });
  });
}
