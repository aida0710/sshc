import type { WebSocketRoute } from "@playwright/test";
import { expect, openApplication, test } from "./support/environment";
import { terminalKeyboard } from "./support/terminal";
import { chooseEngine, serveTwoRemoteMachines } from "./support/twoRemoteMachines";

// リモートの接続先との接続が黙って止まり、打った文字が届かないまま切れたときのこと。

const lostInput = "Some input may not have arrived";

test("打った文字に何も返らないまま接続が切れると、つながり直した知らせが、届いていない入力があるかもしれないと言う", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  const streams: WebSocketRoute[] = [];
  let received = "";
  await page.routeWebSocket(/\/engines\/mirage\/terminal\/stream/, (socket) => {
    streams.push(socket);
    const greeting = Buffer.from("mirage$ ");
    socket.send(JSON.stringify({ replay: { start: 0, next: greeting.length, end: greeting.length, truncated: false } }));
    socket.send(greeting);
    socket.onMessage((message) => { if (typeof message !== "string") received += message.toString("utf8"); });
  });
  await openApplication(page, installation);
  await chooseEngine(page, "mirage");
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText("mirage$");

  await terminalKeyboard(page).focus();
  await page.keyboard.type("long instructions");
  await expect.poll(() => received).toContain("long instructions");
  await streams[0]!.close();
  await expect.poll(() => streams.length).toBe(2);
  const offlineNotice = page.locator("[data-offline-notice=restored]");
  await expect(offlineNotice).toContainText(lostInput);

  // 何も打たずに切れたときは、つながり直したことだけを言う。
  await expect(offlineNotice).toHaveCount(0, { timeout: 10_000 });
  await streams[1]!.close();
  await expect(offlineNotice).toContainText("Connected");
  await expect(offlineNotice).not.toContainText(lostInput);
});
