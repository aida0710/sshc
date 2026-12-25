import type { Page, Route } from "@playwright/test";
import { openShellAsClaudeCode, prompt, reply, reportAsClaudeCode, serveConversation, showChatAlone } from "./support/claudeCodeConversation";
import { expect, openApplication, test } from "./support/environment";
import { serveEngineFromThisMachine } from "./support/remoteEngine";
import { openShellOnR100 } from "./support/twoRemoteMachines";

test.use({ viewport: { width: 1280, height: 800 } });

const phoneScreen = { width: 412, height: 842 };
// longConversation は、どの大きさの画面でも何画面ぶんにもなる会話である。
const longConversation = Array.from({ length: 24 }, (_, index) => [
  prompt(`u${index}`, `依頼 ${index + 1}`),
  reply(`a${index}`, `返事 ${index + 1}\n\n並び順を決めている場所を読み、フォルダを先に並べるように直しました。`),
]).flat();

const conversationLog = (page: Page) => page.getByRole("log", { name: "Conversation with Claude Code" });
const scrollPlace = (page: Page) => conversationLog(page).evaluate((log) => Math.round(log.parentElement!.scrollTop));

// serveBreakableConnection は、cut で画面とエンジンの間を切る。切れているあいだ、画面の要求には refuse が答え、
// ターミナルのストリームは閉じる。refused は、切れてから断った要求の道筋である。
async function serveBreakableConnection(page: Page, refuse: (route: Route) => Promise<void>) {
  let broken = false;
  const refused: string[] = [];
  const closeStreams: (() => Promise<void>)[] = [];
  await page.route("**/api/v1/terminal/**", async (route) => {
    if (!broken) return route.fallback();
    refused.push(new URL(route.request().url()).pathname);
    return refuse(route);
  });
  await page.routeWebSocket("**/terminal/stream?**", (socket) => {
    socket.connectToServer();
    closeStreams.push(() => socket.close());
  });
  return {
    refusals: (path: RegExp) => refused.filter((made) => path.test(made)).length,
    async cut() {
      broken = true;
      for (const closeStream of closeStreams) await closeStream();
    },
    restore() { broken = false; },
  };
}

const offlineNotice = (page: Page) => page.locator("[data-offline-notice]").filter({ visible: true });
const disconnectionModal = (page: Page) => page.getByRole("dialog", { name: "Could not connect to r100 over SSH" });

// readThroughDisconnect は、会話をさかのぼって読んでいるあいだに接続が切れて戻っても、同じ所を読み続けられることを
// 確かめる。expectNotice は、切れているあいだに出る知らせを確かめる。
async function readThroughDisconnect(page: Page, connection: Awaited<ReturnType<typeof serveBreakableConnection>>, expectNotice: () => Promise<void>) {
  await showChatAlone(page);
  await conversationLog(page).hover({ position: { x: 40, y: 40 }, force: true });
  await page.mouse.wheel(0, -900);
  await expect(page.getByRole("button", { name: /^Go to the latest/ })).toBeVisible();
  const place = await scrollPlace(page);

  await connection.cut();
  // 一覧と会話の読み取りが、どちらも断られるまで待つ。2回目を頼んだときには、1回目の答えは画面に届いている。
  for (const read of [/\/terminal\/sessions$/, /\/conversation$/]) {
    await expect.poll(() => connection.refusals(read), { message: String(read), timeout: 15_000 }).toBeGreaterThan(1);
  }
  await expect(conversationLog(page)).toBeVisible();
  await expectNotice();
  expect(await scrollPlace(page)).toBe(place);
  expect(await conversationLog(page).evaluate((log) => Number(getComputedStyle(log).opacity))).toBeLessThan(0.6);

  connection.restore();
  await expect(page.locator("[data-terminal-host][data-offline]")).toHaveCount(0, { timeout: 20_000 });
  await expect.poll(() => conversationLog(page).evaluate((log) => Number(getComputedStyle(log).opacity))).toBe(1);
  expect(await scrollPlace(page)).toBe(place);
}

for (const [device, viewport] of [["a PC", { width: 1280, height: 800 }], ["a phone", phoneScreen]] as const) {
  test(`on ${device}, the chat being read stays, dimmed, behind the modal while the remote session cannot be reached`, async ({ page, installation }) => {
    await serveEngineFromThisMachine(page, { alias: "r100" });
    await serveConversation(page, longConversation);
    const connection = await serveBreakableConnection(page, (route) => route.fulfill({
      status: 502, contentType: "application/problem+json",
      json: { code: "remote_engine_connect_failed", message: "request rejected", reason: "connect_timed_out", waitedSeconds: 15 },
    }));
    await openApplication(page, installation);
    await openShellOnR100(page);
    await reportAsClaudeCode(page, "state=idle");
    await page.setViewportSize(viewport);
    await readThroughDisconnect(page, connection, async () => {
      await expect(disconnectionModal(page)).toBeVisible();
      // 同じことを、後ろのターミナルの知らせでは言わない。
      await expect(offlineNotice(page)).toHaveCount(0);
    });
    await expect(disconnectionModal(page)).toHaveCount(0);
  });
}

test("closing the disconnection modal shows the last screen, and it comes back only for the next disconnection", async ({ page, installation }) => {
  await serveEngineFromThisMachine(page, { alias: "r100" });
  const connection = await serveBreakableConnection(page, (route) => route.fulfill({
    status: 502, contentType: "application/problem+json",
    json: { code: "remote_engine_unreachable", message: "request rejected" },
  }));
  const modal = page.getByRole("dialog", { name: "Could not connect to r100" });
  await openApplication(page, installation);
  await openShellOnR100(page);
  const terminal = page.getByRole("textbox", { name: "Terminal input" });
  await expect(terminal).toBeFocused();

  await connection.cut();
  await expect(modal).toBeFocused();
  // サイドバーは、モーダルを閉じなくても使える。そこで開いたものは、モーダルを閉じない。
  await page.getByRole("button", { name: /^Choose the remote session engine/ }).click();
  await page.keyboard.press("Escape");
  await expect(modal).toBeVisible();

  await modal.getByRole("button", { name: "Close and show the last screen" }).click();
  await expect(modal).toHaveCount(0);
  await expect(terminal).toBeFocused();
  await expect(offlineNotice(page)).toContainText("Connection dropped");
  const refusedBefore = connection.refusals(/\/terminal\/sessions$/);
  await expect.poll(() => connection.refusals(/\/terminal\/sessions$/), { timeout: 15_000 }).toBeGreaterThan(refusedBefore + 1);
  await expect(modal).toHaveCount(0);

  // つながったことは、ターミナルのストリームと、一覧の読み取りの両方で決まる。一覧が答える前にもう一度切ると、同じ
  // 切断の続きになる。
  const listed = page.waitForResponse((response) => response.ok() && /\/terminal\/sessions$/.test(new URL(response.url()).pathname));
  connection.restore();
  await listed;
  await expect(page.locator("[data-terminal-host][data-offline]")).toHaveCount(0, { timeout: 20_000 });
  await connection.cut();
  await expect(modal).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
});

test("Reconnect now also attaches the terminal at once, however long its own wait has become", async ({ page, installation }) => {
  await serveEngineFromThisMachine(page, { alias: "r100" });
  const connection = await serveBreakableConnection(page, (route) => route.fulfill({
    status: 502, contentType: "application/problem+json",
    json: { code: "remote_engine_unreachable", message: "request rejected" },
  }));
  await openApplication(page, installation);
  await openShellOnR100(page);
  await connection.cut();
  // ターミナルは1・2・4秒と待って試し直すので、3回目を断ったあとは、次まで8秒待つ。
  await expect.poll(() => connection.refusals(/\/stream$/), { timeout: 20_000 }).toBe(3);
  connection.restore();
  await page.getByRole("button", { name: "Reconnect now" }).click();
  await expect(page.locator("[data-terminal-host][data-offline]")).toHaveCount(0, { timeout: 4_000 });
});

test("the chat being read stays, dimmed, while the browser has lost the network", async ({ page, installation }) => {
  await serveConversation(page, longConversation);
  const connection = await serveBreakableConnection(page, (route) => route.abort("internetdisconnected"));
  await openApplication(page, installation);
  await openShellAsClaudeCode(page, "state=idle");
  await page.setViewportSize(phoneScreen);
  await readThroughDisconnect(page, connection, async () => {
    await expect(offlineNotice(page)).toContainText("Connection dropped");
    await expect(disconnectionModal(page)).toHaveCount(0);
  });
});
