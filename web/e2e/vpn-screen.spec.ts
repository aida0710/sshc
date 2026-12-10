import type { Page, Route } from "@playwright/test";
import { expect, openApplication, test } from "./support/environment";
import { vpnOverviewPath } from "./support/vpn";

// VPN画面を開いたときと、「切断」。
//
// 画面を開いたときは、ルートの状態を確かめる（docker を読む）のを待たずにプロファイルの
// 一覧を見せる。ルートの状態は画面の外でも変わるので、開いているあいだは読み直す。
// ルートを使っている接続があれば、切断の前に本数を示して確かめる。
//
// 本物のルートには Docker と VPN サーバーが要るので、VPN の API は固定の値で答える。

type RouteState = { running: boolean; openConnections: number; checking?: boolean };

const labProfile = {
  name: "lab",
  backend: "wireguard",
  wireguard: { servers: ["vpn.example.jp"] },
};

function overviewOf(state: RouteState) {
  return {
    available: true,
    checking: state.checking ?? false,
    profiles: [
      {
        profile: labProfile,
        running: state.running,
        relaySocket: state.running ? "/home/fixture/.ssh/sshc/vpn/lab/engine.sock" : "",
        connections: ["lab-db", "lab-web"],
        openConnections: state.openConnections,
      },
    ],
  };
}

// answerVPN は、VPN の API を state のとおりに答える。切断の要求は state を止め、
// 受け取った回数を数える。
async function answerVPN(page: Page, state: RouteState): Promise<{ disconnects: number }> {
  const received = { disconnects: 0 };
  const reply = (route: Route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(overviewOf(state)) });
  await page.route(vpnOverviewPath, reply);
  await page.route("**/api/v1/vpn/profiles/lab/route", (route) => {
    if (route.request().method() === "DELETE") {
      received.disconnects += 1;
      state.running = false;
      state.openConnections = 0;
    }
    return reply(route);
  });
  return received;
}

async function openVPN(page: Page) {
  await page.evaluate(() => {
    window.history.pushState(null, "", "/vpn");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.getByRole("heading", { name: "VPN", level: 2 })).toBeVisible();
}

test("the VPN screen shows a route that was started elsewhere, without being reopened", async ({ page, installation }) => {
  const state: RouteState = { running: false, openConnections: 0 };
  await answerVPN(page, state);
  await openApplication(page, installation);
  await openVPN(page);
  const route = page.getByRole("article", { name: "lab" });
  await expect(route).toContainText("stopped");
  await expect(route.getByRole("button", { name: "Disconnect" })).toBeDisabled();

  // ほかの画面の SSH の接続が、ルートを起動する。
  state.running = true;
  state.openConnections = 1;

  await expect(route).toContainText("route open", { timeout: 15_000 });
  await expect(route.getByRole("button", { name: "Disconnect" })).toBeEnabled();
});

test("disconnecting a route that connections use asks first and says how many are cut", async ({ page, installation }) => {
  const state: RouteState = { running: true, openConnections: 2 };
  const received = await answerVPN(page, state);
  await openApplication(page, installation);
  await openVPN(page);
  const route = page.getByRole("article", { name: "lab" });
  await expect(route).toContainText("route open");

  await route.getByRole("button", { name: "Disconnect" }).click();
  const dialog = page.getByRole("dialog", { name: "Disconnect lab?" });
  await expect(dialog).toContainText("The connections using this VPN route (2) are disconnected too");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(received.disconnects).toBe(0);

  await route.getByRole("button", { name: "Disconnect" }).click();
  await page.getByRole("dialog", { name: "Disconnect lab?" }).getByRole("button", { name: "Disconnect" }).click();

  await expect(route).toContainText("stopped");
  expect(received.disconnects).toBe(1);
});

test("disconnecting a route that no connection uses does not ask", async ({ page, installation }) => {
  const state: RouteState = { running: true, openConnections: 0 };
  const received = await answerVPN(page, state);
  await openApplication(page, installation);
  await openVPN(page);
  const route = page.getByRole("article", { name: "lab" });

  await route.getByRole("button", { name: "Disconnect" }).click();

  await expect(route).toContainText("stopped");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(received.disconnects).toBe(1);
});

test("the VPN screen lists the profiles before the route states are checked", async ({ page, installation }) => {
  let answerRoutes: () => void = () => undefined;
  const routesChecked = new Promise<void>((resolve) => {
    answerRoutes = resolve;
  });
  await page.route(vpnOverviewPath, async (route) => {
    const waitForRoutes = new URL(route.request().url()).searchParams.get("waitForRoutes") !== "false";
    // ルートの状態を確かめる読み取りは、検査が許すまで答えない（mac の遅い docker の代わり）。
    if (waitForRoutes) await routesChecked;
    const body = overviewOf({ running: true, openConnections: 0, checking: !waitForRoutes });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await openApplication(page, installation);
  await openVPN(page);

  const route = page.getByRole("article", { name: "lab" });
  await expect(route).toContainText("checking");
  await expect(route.getByRole("button", { name: "Disconnect" })).toBeDisabled();

  answerRoutes();

  await expect(route).toContainText("route open");
  await expect(route.getByRole("button", { name: "Disconnect" })).toBeEnabled();
});

test("lists each VPN profile with its protocol, route state, and connections in both languages", async ({ page, installation }) => {
  // Example hosts only: reserved example domains and fixture connection names.
  const profiles = [
    { profile: labProfile, running: true, relaySocket: "/home/fixture/.ssh/sshc/vpn/lab/engine.sock",
      connections: ["lab-db", "lab-web"], openConnections: 1 },
    { profile: { name: "office", backend: "openvpn", openvpn: { servers: ["vpn.example.com"], username: "alice" } },
      running: false, relaySocket: "", connections: ["office-git"], openConnections: 0 },
    { profile: { name: "datacenter", backend: "ikev2",
      ikev2: { server: "ike.example.org", authentication: "eap-mschapv2", identity: "alice" } },
      running: true, relaySocket: "/home/fixture/.ssh/sshc/vpn/datacenter/engine.sock",
      connections: ["dc-bastion"], openConnections: 0 },
  ];
  await page.route(vpnOverviewPath, (route) => route.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ available: true, checking: false, profiles }) }));
  await openApplication(page, installation);
  await openVPN(page);
  for (const name of ["lab", "office", "datacenter"]) {
    await expect(page.getByRole("article", { name })).toBeVisible();
  }
  await expect(page.getByRole("article", { name: "lab" })).toContainText("route open");
  await expect(page.getByRole("article", { name: "office" })).toContainText("stopped");

  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/vpn-desktop-en.png` });
    await page.evaluate(() => window.localStorage.setItem("sshc.language", "ja"));
    await page.reload();
    await openVPN(page);
    await expect(page.getByRole("article", { name: "office" })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/vpn-desktop-ja.png` });
  }
});

// 用意の途中の段階の文は、状態の列より長い（日本語の「スマートフォンでの承認を待っています」など）。
// 列からはみ出すと、隣の「接続」の列の文に重なって読めなくなる。
test("a route being prepared says its stage without covering the connections beside it", async ({ page, installation }) => {
  const preparing = { profile: labProfile, running: true, relaySocket: "", connections: [], openConnections: 0, phase: "approval" };
  await page.route(vpnOverviewPath, (route) => route.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ available: true, checking: false, profiles: [preparing] }) }));
  await openApplication(page, installation);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => window.localStorage.setItem("sshc.language", "ja"));
  await page.reload();
  await openVPN(page);

  const route = page.getByRole("article", { name: "lab" });
  const stage = await route.getByText("スマートフォンでの承認を待っています").boundingBox();
  const connections = await route.getByText("まだありません。").boundingBox();
  if (stage === null || connections === null) throw new Error("the stage or the connections are not on the screen");
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/vpn-preparing-desktop-ja.png` });
  }
  expect(stage.x + stage.width).toBeLessThanOrEqual(connections.x);
});

// Tailscale はサーバーもユーザー名も持たない。方式を選ぶと、キーとタグの欄に変わり、tailnet の
// 名前で接続できるよう DNS サーバーの欄に tailscaled のアドレスが入る。
test("choosing Tailscale asks for a key and tags and starts from the tailnet resolver", async ({ page, installation }) => {
  await page.route(vpnOverviewPath, (route) => route.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ available: true, checking: false, profiles: [] }) }));
  await openApplication(page, installation);
  await openVPN(page);

  await page.getByLabel("Name").fill("tailnet");
  await page.getByLabel("Type").selectOption("tailscale");

  await expect(page.getByLabel("DNS inside the VPN")).toHaveValue("100.100.100.100");
  await expect(page.getByLabel("VPN server")).toHaveCount(0);
  // シークレットの欄は、表示を切り替えるボタンも同じ名前を含むので、入力欄を型で選ぶ。
  await expect(page.locator('input[type="password"]')).toHaveAccessibleName("Tailscale key");
  await expect(page.getByRole("link", { name: "Use a Tailscale VPN (opens the documentation)" }))
    .toHaveAttribute("href", "https://aida0710.github.io/sshc/en/vpn/tailscale");
  await page.getByLabel("Tags").fill("tag:sshc");
  await expect(page.getByLabel("Subnet routes")).toHaveValue("off");
  await expect(page.getByLabel("Control server")).toHaveValue("");

  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    // フォームの全体が1枚に入る高さにする。画面は中の枠でスクロールするので、fullPage では入らない。
    await page.setViewportSize({ width: 1280, height: 1300 });
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/vpn-tailscale-form-desktop-en.png` });
    await page.evaluate(() => window.localStorage.setItem("sshc.language", "ja"));
    await page.reload();
    await openVPN(page);
    await page.getByLabel("名前").fill("tailnet");
    await page.getByLabel("方式").selectOption("tailscale");
    await page.getByLabel("タグ").fill("tag:sshc");
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/vpn-tailscale-form-desktop-ja.png` });
    await page.setViewportSize({ width: 412, height: 1700 });
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/vpn-tailscale-form-phone-ja.png` });
  }
});
