import { expect, openApplication, openLocalShell, test } from "./support/environment";

// 画面が自分で続ける通信（切れたターミナルのつなぎ直し、一覧と設定の読み直し、Vault の確かめ直し）の、エンジンの道筋。
const unattendedRequests = [
  /^POST \/api\/v1\/terminal\/sessions\/[^/]+\/stream$/,
  /^GET \/api\/v1\/terminal\/sessions$/,
  /^GET \/api\/v1\/terminal\/workspaces$/,
  /^GET \/api\/v1\/settings$/,
  /^GET \/api\/v1\/metadata$/,
  /^GET \/api\/v1\/passwords$/,
];

test("a dropped network shows only the terminal's own notice, and leaves nothing behind once it is back", async ({ page, installation }) => {
  let networkLost = false;
  const failed = new Set<string>();
  await page.route("**/api/**", async (route) => {
    if (!networkLost) return route.fallback();
    failed.add(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return route.abort("internetdisconnected");
  });
  const closeStreams: (() => Promise<void>)[] = [];
  await page.routeWebSocket("**/terminal/stream?**", (socket) => {
    socket.connectToServer();
    closeStreams.push(() => socket.close());
  });
  await openApplication(page, installation);
  await openLocalShell(page);
  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await expect(terminal).toContainText(/[$#%>]/, { timeout: 20_000 });

  networkLost = true;
  for (const closeStream of closeStreams) await closeStream();
  const offlineNotice = terminal.locator("[data-offline-notice]");
  await expect(offlineNotice).toContainText("Connection dropped");
  // 画面に戻ったときの読み直しも、届かずに終わる。
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  for (const request of unattendedRequests) await expect.poll(() => [...failed].some((made) => request.test(made)), { message: String(request) }).toBe(true);
  const sharedFailure = page.getByRole("heading", { name: "The operation could not be completed" });
  await expect(sharedFailure).toHaveCount(0);

  networkLost = false;
  await expect(terminal.locator("[data-terminal-host]")).not.toHaveAttribute("data-offline", "", { timeout: 20_000 });
  await expect(sharedFailure).toHaveCount(0);
});
