import type { Page, Request } from "@playwright/test";
import { expect, openApplication, openLocalShell, test, windowsShell } from "./support/environment";
import { serveEngineFromThisMachine } from "./support/remoteEngine";
import { terminalKeyboard } from "./support/terminal";
import { watchTerminalStream } from "./support/terminalStream";

// Vault の自動ロックは、ユーザーが最後に画面を操作したときから数える。画面は、操作したときにだけ
// sshc エンジンへ知らせる。

const reportPath = "/api/v1/passwords/user-operation";
// 画面が知らせを送る間隔（userOperationReportIntervalMs）。
const reportIntervalMs = 15_000;

const isReport = (request: Request) => new URL(request.url()).pathname === reportPath;

function countReports(page: Page): () => number {
  let reports = 0;
  page.on("request", (request) => { if (isReport(request)) reports += 1; });
  return () => reports;
}

// letReportsSettle は、ここまでの操作をすべて知らせ終わらせ、次の操作がすぐ知らされる所まで時計を進める。
async function letReportsSettle(page: Page) {
  await page.clock.runFor(reportIntervalMs);
  await page.clock.runFor(reportIntervalMs);
}

test("ターミナルに入力するとVaultに知らせ、出力が続くだけでは知らせない", async ({ page, installation }) => {
  test.skip(windowsShell, "出力を続けるコマンドを sh で書いている");
  await page.clock.install();
  await openApplication(page, installation);
  const stream = watchTerminalStream(page);
  await openLocalShell(page);
  await terminalKeyboard(page).focus();
  await page.keyboard.type("while :; do echo tick; sleep 0.1; done");
  await page.keyboard.press("Enter");
  await expect.poll(() => stream.output()).toContain("tick\r\ntick");
  await letReportsSettle(page);

  const reports = countReports(page);
  const outputBefore = stream.output().length;
  // 画面の定期の読み取りも、このあいだに何度も走る。
  await page.clock.runFor(reportIntervalMs * 4);
  await expect.poll(() => stream.output().length).toBeGreaterThan(outputBefore);
  expect(reports()).toBe(0);

  const answered = page.waitForResponse((response) => isReport(response.request()));
  await page.keyboard.press("Control+c");
  expect((await answered).status()).toBe(204);
});

for (const { operation, operate } of [
  { operation: "クリック", operate: (page: Page) => page.getByRole("main").click({ position: { x: 5, y: 5 } }) },
  { operation: "スクロール", operate: (page: Page) => page.mouse.wheel(0, 100) },
]) {
  test(`${operation}するとVaultに知らせ、ポインタを動かすだけでは知らせない`, async ({ page, installation }) => {
    await page.clock.install();
    await openApplication(page, installation);
    await letReportsSettle(page);

    const reports = countReports(page);
    await page.mouse.move(400, 300);
    await page.mouse.move(500, 350, { steps: 5 });
    await page.clock.runFor(reportIntervalMs);
    expect(reports()).toBe(0);

    const answered = page.waitForResponse((response) => isReport(response.request()));
    await operate(page);
    expect((await answered).status()).toBe(204);
  });
}

for (const { connected, vaults, reports: expectedReports } of [
  { connected: true, vaults: "このマシンのVaultと接続先のVaultの両方", reports: 2 },
  { connected: false, vaults: "このマシンのVaultだけ", reports: 1 },
]) {
  test(`${connected ? "つながっている" : "つながっていない"}リモートセッションを操作すると、${vaults}に知らせる`, async ({ page, installation }) => {
    // pelican のエンジンの要求は、このマシンのエンジンへ送る。両方への知らせが、同じ宛先への2回の要求になる。
    await serveEngineFromThisMachine(page, { alias: "pelican" });
    await page.route("**/api/v1/engines", (route) => route.fulfill({ json: { engines: [{ id: "pelican", alias: "pelican", connected }] } }));
    await page.clock.install();
    await openApplication(page, installation);
    await openLocalShell(page);
    await page.keyboard.press("Control+2");
    await expect(page.locator("[data-remote-session-frame]")).toHaveText("Remote session: pelican");
    await letReportsSettle(page);

    const reports = countReports(page);
    await page.keyboard.press("Shift");
    await expect.poll(reports).toBe(expectedReports);
    await letReportsSettle(page);
    expect(reports()).toBe(expectedReports);
  });
}
