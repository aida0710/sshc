import { expect, type Page } from "@playwright/test";
import { serveEngineFromThisMachine } from "./remoteEngine";

// mirageSession は、mirage のエンジンで動いているただ1つのセッションである。
export const mirageSession = {
  id: "mirage-session", kind: "shell", workspaceId: "default", title: "mirage-session", startedAt: "2026-10-29T00:00:00Z",
  state: "connected", problem: "", forwards: [],
};

const mirageApi = "/api/v1/engines/mirage/";

export type MirageRecord = {
  // requests は、このページが mirage へ送った要求（「GET terminal/sessions」の形）。
  requests: string[];
  // typed は、このページが mirage のターミナルへ送った文字。
  typed: () => string;
};

// serveTwoRemoteMachines は、page に2つのリモートセッションを見せる。r100 はこのマシンのエンジンが答える本物で、
// mirage はここで答える作りものである。mirage へ送ったものは、どのタブが送ったかを確かめられるよう、ページごとに
// 控えて返す。
export async function serveTwoRemoteMachines(page: Page): Promise<MirageRecord> {
  await serveEngineFromThisMachine(page, { alias: "r100" });
  // mirage は接続していないと答える。接続していると、選んでいないタブも、通知の印のために一覧を読む。
  await page.route("**/api/v1/engines", (route) => route.fulfill({
    json: { engines: [{ id: "r100", alias: "r100", connected: true }, { id: "mirage", alias: "mirage", connected: false }] },
  }));
  const requests: string[] = [];
  let typed = "";
  await page.route(`**${mirageApi}**`, async (route) => {
    const request = route.request();
    const operation = new URL(request.url()).pathname.slice(mirageApi.length);
    requests.push(`${request.method()} ${operation}`);
    if (operation === "terminal/sessions") return route.fulfill({ json: { sessions: [mirageSession], maxSessions: 50 } });
    if (operation === `terminal/sessions/${mirageSession.id}/stream`) return route.fulfill({ status: 201, json: { streamTicket: "mirage-ticket" } });
    if (operation === "terminal/restore") return route.fulfill({ json: { sessions: [] } });
    if (operation === "sftp/transfers") {
      return route.fulfill({ json: {
        maxConcurrent: 2, clearCompletedAfterSeconds: 0, processingStopped: false, largeFileThresholdBytes: 16777216, largeFileParallelism: 4,
        largeFileChunkBytes: 33554432, speedLimitBytesPerSecond: 0, autoReconnect: false, maxReconnectAttempts: 0, jobs: [],
      } });
    }
    if (request.method() !== "GET") return route.fulfill({ status: 204 });
    // ほかの読み取りは、このマシンの答えを mirage のものとして返す。route.fetch はブラウザの Sec-Fetch-Site を
    // 付けないので、同じ画面からの読み取りとして付け直す。
    const response = await route.fetch({
      url: request.url().replace(mirageApi, "/api/v1/"),
      headers: { ...request.headers(), "sec-fetch-site": "same-origin" },
    });
    return route.fulfill({ response });
  });
  await page.routeWebSocket(/\/engines\/mirage\/terminal\/stream/, (socket) => {
    const greeting = Buffer.from("mirage$ ");
    socket.send(JSON.stringify({ replay: { start: 0, next: greeting.length, end: greeting.length, truncated: false } }));
    socket.send(greeting);
    // 入力はバイナリで届く。文字列は、大きさや見えているかの知らせである。
    socket.onMessage((message) => { if (typeof message !== "string") typed += message.toString("utf8"); });
  });
  return { requests, typed: () => typed };
}

// engineSwitcher は、サイドバーの［リモートセッション］で、選んでいるエンジンの名前を出しているボタン。
export const engineSwitcher = (page: Page) => page.getByRole("button", { name: /^Choose the remote session engine/ });

export async function chooseEngine(page: Page, name: "localhost" | "r100" | "mirage") {
  await engineSwitcher(page).click();
  await page.getByRole("list", { name: "Engines", exact: true }).getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expectShownEngine(page, name);
}

export async function expectShownEngine(page: Page, name: string) {
  await expect(engineSwitcher(page)).toHaveAccessibleName(new RegExp(`now: ${name}`));
}

// openShellOnR100 は、r100 を選んでシェルを1つ開き、プロンプトが出るまで待つ。
export async function openShellOnR100(page: Page) {
  await chooseEngine(page, "r100");
  await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "New session", exact: true }).click();
  await page.getByRole("dialog", { name: "New session" }).getByRole("button", { name: /^Local shell, r100/ }).click();
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/, { timeout: 20_000 });
}

// connectMirage は、mirage を接続済みにする。返す関数を呼ぶと、mirage のセッションで動いているプログラムが許可を待ち始める。
export async function connectMirage(page: Page): Promise<(message: string) => void> {
  const working = { state: "working", version: 1, changedAt: "2026-10-29T00:00:01Z" };
  let programStatus: object = working;
  await page.route("**/api/v1/engines", (route) => route.fulfill({
    json: { engines: [{ id: "r100", alias: "r100", connected: true }, { id: "mirage", alias: "mirage", connected: true }] },
  }));
  await page.route(`**${mirageApi}terminal/sessions`, (route) => route.request().method() === "GET"
    ? route.fulfill({ json: { sessions: [{ ...mirageSession, programStatus, mainProgramStatus: programStatus }], maxSessions: 50 } })
    : route.fallback());
  return (message) => { programStatus = { state: "blocked", kind: "permission", message, version: 2, changedAt: "2026-10-29T00:00:02Z" }; };
}

// silenceMirage は、mirage への要求を、答えが来ないままにする。SSH の接続は残っているので、一覧はつながっていると答える。
export async function silenceMirage(page: Page): Promise<string[]> {
  const waiting: string[] = [];
  await page.route("**/api/v1/engines", (route) => route.fulfill({
    json: { engines: [{ id: "r100", alias: "r100", connected: true }, { id: "mirage", alias: "mirage", connected: true }] },
  }));
  await page.route("**/api/v1/engines/mirage/**", (route) => {
    waiting.push(new URL(route.request().url()).pathname);
    return new Promise(() => {});
  });
  return waiting;
}
