import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openApplication, openSection, test } from "./support/environment";
import { drawnRows } from "./support/terminal";

const visualDirectory = process.env.SSHC_VISUAL_DIR;

// 別のマシン（mirage）の開発サーバーが出す行。押しやすいよう、リンクを行の頭に置く。
const devServerOutput = "VITE ready\r\nhttp://localhost:5173/app\r\n";

const forwardListen = "127.0.0.1:41234";

type Session = Record<string, unknown> & { id: string; forwards: unknown[] };

// mockSession は、セッションの一覧・入出力・転送の操作を答える。転送の要求は requests に残す。
async function mockSession(page: Page, session: Session) {
  const requests: { method: string; path: string; body: string }[] = [];
  let forwards: unknown[] = session.forwards;
  const list = () => JSON.stringify({ sessions: [{ ...session, forwards }], maxSessions: 50 });
  await page.route("**/api/v1/terminal/sessions**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/stream")) {
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ streamTicket: session.id }) });
      return;
    }
    if (path.includes("/forwards")) {
      requests.push({ method: request.method(), path, body: request.postData() ?? "" });
      forwards = request.method() === "POST"
        ? [{ id: "pf-1", kind: "local", listen: forwardListen, to: "localhost:5173", problem: "", temporary: true }]
        : [];
      await route.fulfill({ status: request.method() === "POST" ? 201 : 200, contentType: "application/json", body: list() });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: list() });
  });
  await page.routeWebSocket("**/terminal/stream?**", (socket) => {
    socket.send(Buffer.from(devServerOutput));
  });
  return requests;
}

// 押したときに開けておくタブの代わりを置き、そのタブに入れた行き先と、すぐ開いた行き先を記録する。
async function recordOpenedTabs(page: Page) {
  await page.addInitScript(() => {
    const record = (url: unknown) => {
      document.documentElement.dataset.openedUrl = String(url);
    };
    window.open = (target) => {
      if (target !== "about:blank") {
        record(target);
        return null;
      }
      return { opener: window, close: () => undefined, location: { replace: record } } as unknown as Window;
    };
  });
}

async function clickLink(page: Page, { modifier }: { modifier: boolean }) {
  const row = drawnRows(page).locator(":scope > div").filter({ hasText: "http://localhost:5173/app" }).first();
  await expect(row).toBeVisible();
  const bounds = await row.boundingBox();
  if (bounds === null) throw new Error("the link's row is not visible");
  // xterm の画面は、DOM の字の行の上で押されたことを受け取る。リンクは行の頭にあるので、頭から少し右を押す。
  const x = bounds.x + 25;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  if (modifier) await page.keyboard.down("Control");
  await page.mouse.click(x, y);
  if (modifier) await page.keyboard.up("Control");
}

const sshSession: Session = {
  id: "dev-server", kind: "ssh", alias: "mirage", workspaceId: "default", title: "mirage", startedAt: "2026-12-08T00:00:00Z",
  state: "connected", problem: "", forwards: [],
};

test("SSH のセッションの localhost のリンクは、ポートを転送してから開き、転送を止められる", async ({ page, installation }) => {
  await recordOpenedTabs(page);
  const requests = await mockSession(page, sshSession);
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await expect(page.getByRole("region", { name: "Terminal for mirage" })).toContainText("http://localhost:5173/app");

  await clickLink(page, { modifier: true });
  await expect(page.locator("html")).toHaveAttribute("data-opened-url", "http://localhost:41234/app");
  expect(requests.find((request) => request.method === "POST")?.body).toBe(JSON.stringify({ kind: "local", listenPort: 0, destination: "localhost:5173" }));
  const notice = page.locator("[data-localhost-forward-notice]");
  await expect(notice).toHaveAttribute("data-localhost-forward-notice", "opened");
  await expect(notice).toContainText("Opened localhost:5173 on mirage through a forward");
  await expect(notice.getByRole("link", { name: "http://localhost:41234/app" })).toBeVisible();
  if (visualDirectory !== undefined) {
    await page.screenshot({ path: join(visualDirectory, "terminal-localhost-link-opened.png") });
  }

  await notice.getByRole("button", { name: "Stop forwarding" }).click();
  await expect(notice).toHaveCount(0);
  expect(requests.at(-1)).toMatchObject({ method: "DELETE", path: "/api/v1/terminal/sessions/dev-server/forwards/pf-1" });
});

test("SSH のセッションの localhost のリンクのメニューは、ブラウザで開く代わりに転送して開く", async ({ page, installation }) => {
  await mockSession(page, sshSession);
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await expect(page.getByRole("region", { name: "Terminal for mirage" })).toContainText("http://localhost:5173/app");

  await clickLink(page, { modifier: false });
  const actions = page.getByRole("dialog", { name: "Terminal link actions" });
  await expect(actions.getByRole("button", { name: "Forward and open" })).toBeVisible();
  await expect(actions.getByRole("button", { name: "Open in browser" })).toHaveCount(0);
  if (visualDirectory !== undefined) {
    await page.screenshot({ path: join(visualDirectory, "terminal-localhost-link-menu.png") });
  }
});

test("ローカルシェルの localhost のリンクは、転送せずにそのまま開く", async ({ page, installation }) => {
  await recordOpenedTabs(page);
  const requests = await mockSession(page, { ...sshSession, id: "local-dev", kind: "shell", alias: undefined, title: "dev" });
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText("http://localhost:5173/app");

  await clickLink(page, { modifier: true });
  await expect(page.locator("html")).toHaveAttribute("data-opened-url", "http://localhost:5173/app");
  expect(requests).toEqual([]);
  await expect(page.locator("[data-localhost-forward-notice]")).toHaveCount(0);
});
