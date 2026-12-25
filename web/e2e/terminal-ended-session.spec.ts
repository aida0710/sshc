import type { Page } from "@playwright/test";
import { playTerminal } from "./support/engineTerminal";
import { changeDisplayLanguage, expect, openApplication, openLocalShell, openSection, test } from "./support/environment";
import { drawnRows, selectionMarks, terminalKeyboard, terminalScrollbarSlider } from "./support/terminal";

// 終わったセッションのターミナルは、最後の画面を薄くして残し、下の1つの知らせ（data-offline-notice）が、何が起きたかと
// 操作を出し続ける。帯とカードには出さない（src/terminal/offlineCover.ts）。

// 開いてから 250ms 未満で終わったシェルは、シェルやプロファイルの設定の誤りとして知らせる
// （src/terminal/sessionStatus.ts の endedRightAwayMs）。打った字は開いてすぐシェルに届くので、使っていたシェルが
// 終わったときの見え方を確かめるには、シェル自身にそれより長く待たせてから終える。
const outlastRightAwayExit = "sleep 0.3; ";

test("a shell that fails stays dimmed under one notice that says so, also when it is shown again", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await terminalKeyboard(page).first().focus();
  await page.keyboard.type(`${outlastRightAwayExit}exit 3\n`);

  const offlineNotice = screen.locator("[data-offline-notice]");
  await expect(offlineNotice).toContainText("Session ended");
  await expect(offlineNotice).toContainText("exited 3");
  await expect(screen.locator("[data-terminal-host]")).toHaveAttribute("data-offline", "");
  // 同じことを帯とカードでは言わない。全文は知らせのツールチップにある。
  await expect(screen.locator("[data-notice-card]")).toHaveCount(0);
  await expect(screen.getByText("The program exited with status 3.")).toHaveCount(0);
  await expect(offlineNotice.locator("[title]")).toHaveAttribute("title", "The program exited with status 3.");

  await openSection(page, "Home");
  await openSection(page, "Terminal");
  await expect(offlineNotice).toContainText("Session ended");
});

test("the notice of a failed shell closes the session", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await terminalKeyboard(page).first().focus();
  await page.keyboard.type(`${outlastRightAwayExit}exit 3\n`);
  const list = page.getByRole("navigation", { name: "Primary" }).getByRole("list", { name: "Open sessions" });
  const sessionsBefore = await list.getByRole("listitem").count();

  const offlineNotice = screen.locator("[data-offline-notice]");
  await expect(offlineNotice.getByRole("button", { name: "Reconnect", exact: true })).toHaveCount(0);
  await offlineNotice.getByRole("button", { name: "Close", exact: true }).click();
  await expect(list.getByRole("listitem")).toHaveCount(sessionsBefore - 1);
});

test("a clean exit dims the terminal too, and says the session ended without a status", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await terminalKeyboard(page).first().focus();
  await page.keyboard.type(`${outlastRightAwayExit}exit\n`);

  const offlineNotice = screen.locator("[data-offline-notice]");
  await expect(offlineNotice).toHaveText(/^Session ended\s*Close$/);
  await expect(screen.locator("[data-terminal-host]")).toHaveAttribute("data-offline", "");
});

test("a dimmed terminal still scrolls back, and what is selected in it is copied", async ({ page, context, installation }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await terminalKeyboard(page).first().focus();
  await page.keyboard.type(`seq -f 'dimmed-line-%g' 1 200; ${outlastRightAwayExit}exit 3\n`);
  await expect(screen.locator("[data-offline-notice]")).toContainText("Session ended");
  await expect(screen.locator("[data-terminal-host]")).toHaveAttribute("data-offline", "");

  const rows = drawnRows(page).filter({ visible: true });
  const box = (await rows.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const sliderBefore = (await terminalScrollbarSlider(page).boundingBox())!.y;
  await page.mouse.wheel(0, -2000);
  await expect.poll(async () => (await terminalScrollbarSlider(page).boundingBox())!.y).toBeLessThan(sliderBefore);
  await expect(rows).toContainText("dimmed-line-1");

  await page.mouse.move(box.x + 2, box.y + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 3, { steps: 12 });
  await page.mouse.up();
  await expect(selectionMarks(page).first()).toBeAttached();
  await expect.poll(async () => page.evaluate(() => navigator.clipboard.readText())).toContain("dimmed-line-");
});

const hostKeyChange = {
  alias: "pelican", hostName: "192.0.2.10", keyType: "ssh-ed25519", fingerprint: "SHA256:offered",
  savedKeys: [{ path: "/home/ops/.ssh/known_hosts", line: 3, digest: "a".repeat(64), hosts: ["192.0.2.10"], hashed: false, keyType: "ssh-ed25519", fingerprint: "SHA256:saved", deletable: true }],
};

const narrowPhone = { width: 360, height: 800 };

test.describe("スマホ", () => {
  test.use({ viewport: { width: 412, height: 842 }, hasTouch: true, isMobile: true });

  // 理由の長いものと、［鍵を確認］が加わってボタンが3つになるものを含める。
  const reasons = [
    { said: "接続を拒否されました", state: { problem: "connect_refused" } },
    { said: "ネットワークに接続できません", state: { problem: "connect_no_network" } },
    { said: "ホスト鍵が変更されています", state: { problem: "host_key_changed", hostKeyChange } },
    { said: "起動直後に終了（終了コード1）", state: { startedAt: "2026-12-23T00:00:00Z", exited: { code: 1, signal: "", at: "2026-12-23T00:00:00.100Z" } } },
  ];
  // cutWidth は、知らせの文 said が、枠に入らずに切れている幅（px）である。
  const cutWidth = (page: Page, said: string) => page.locator("[data-offline-notice]").getByText(said, { exact: true }).evaluate((text) => {
    const line = text.parentElement!;
    return line.scrollWidth - line.clientWidth;
  });
  for (const { said, state } of reasons) {
    test(`終わった理由「${said}」を、途中で切らずに1行の知らせで言い、もっと狭いスマホでは折り返す`, async ({ page, installation }) => {
      await playTerminal(page, "", { state: "exited", exited: { code: 255, signal: "", at: "2026-12-23T00:00:05Z" }, ...state });
      await openApplication(page, installation);
      await openSection(page, "Terminal");
      await changeDisplayLanguage(page, "ja");

      const offlineNotice = page.locator("[data-offline-notice]");
      await expect(offlineNotice.getByText(said, { exact: true })).toBeVisible();
      expect(await cutWidth(page, said)).toBe(0);
      const { height } = (await offlineNotice.boundingBox())!;

      // もっと狭いスマホでは、知らせの高さを変えずに折り返す。
      await page.setViewportSize(narrowPhone);
      expect(await cutWidth(page, said)).toBe(0);
      // 知らせは動きながら出るので、測るたびに端数（0.0001px ほど）がずれる。折り返しで変わる高さは1行ぶんある。
      expect((await offlineNotice.boundingBox())!.height).toBeCloseTo(height, 1);
    });
  }
});
