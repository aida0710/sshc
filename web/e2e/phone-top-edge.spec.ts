import { execFileSync } from "node:child_process";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { playTerminal } from "./support/engineTerminal";
import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { serveEngineFromThisMachine } from "./support/remoteEngine";
import { waitForStillScreen } from "./support/screen";
import { enlargeText } from "./support/systemFontSize";

// スマホの組み方で、画面の上の端から位置を決める部品（上のバーの下に積む知らせ、引き出すナビゲーション、横向きの
// レール、詳細）が、上のバーとリモートセッションのラベルに重ならないことを確かめる。

const phone = { width: 390, height: 844 };
// 横向きのスマホ。下のバーが左のレールになる（useMediaQuery.ts の navigationRailQuery）。
const phoneOnItsSide = { width: 720, height: 384 };

const remoteSessionLabel = (page: Page) => page.locator("[data-remote-session-frame] > span");
const primaryNavigation = (page: Page) => page.getByRole("navigation", { name: "Primary" });
const pageTopBar = (page: Page) => page.locator("[data-app-header]");

// terminalTopBar は、スマホのターミナルの上のバーである。ナビゲーションを開くボタンを、バーが直接持つ。
function terminalTopBar(page: Page): Locator {
  const terminal = page.getByRole("region", { name: /^Terminal for / }).filter({ visible: true });
  return terminal.getByRole("button", { name: "Navigation", exact: true }).locator("xpath=..");
}

async function topOf(element: Locator): Promise<number> {
  return (await element.boundingBox())!.y;
}

async function bottomOf(element: Locator): Promise<number> {
  const box = (await element.boundingBox())!;
  return box.y + box.height;
}

// offerPelican は、リモートセッションの一覧に pelican を並べる。pelican の要求はこのマシンのエンジンが受けるので、
// このマシンで開いたセッションが pelican にも見える。
async function offerPelican(page: Page) {
  await serveEngineFromThisMachine(page, { alias: "pelican" });
}

// choosePelican は、リモートセッション pelican を選び、ラベルが出るのを待つ。
async function choosePelican(page: Page) {
  await page.getByRole("button", { name: /^Choose the remote session engine/ }).click();
  await page.getByRole("list", { name: "Engines", exact: true }).getByRole("button", { name: /^pelican/ }).click();
  await expect(page.locator("[data-remote-session-frame]")).toHaveText("Remote session: pelican");
}

// closeSessionFromNavigation は、引き出したナビゲーションから、確認なし（Shift）でセッションを1つ閉じ、出た知らせを返す。
async function closeSessionFromNavigation(page: Page): Promise<Locator> {
  await terminalTopBar(page).getByRole("button", { name: "Navigation", exact: true }).click();
  await primaryNavigation(page).getByRole("button", { name: /^Close / }).first().click({ modifiers: ["Shift"] });
  const notice = page.locator("[data-closed-session-toast]");
  await expect(notice).toBeVisible();
  return notice;
}

// expectBelow は、知らせが上のバーより下に出ることを確かめる。知らせは上から降りてきて止まるので、止まるまで待つ。
function expectBelow(notice: Locator, topBar: Locator) {
  return expect.poll(async () => await topOf(notice) - await bottomOf(topBar)).toBeGreaterThanOrEqual(0);
}

test("スマホでリモートセッションを選んでいるあいだ、閉じたセッションの知らせは上のバーに重ならない", async ({ page, installation }) => {
  await offerPelican(page);
  await openApplication(page, installation);
  await openLocalShell(page);
  await openLocalShell(page);
  await choosePelican(page);
  await page.setViewportSize(phone);
  await expect(terminalTopBar(page)).toBeVisible();

  await expectBelow(await closeSessionFromNavigation(page), terminalTopBar(page));
});

test("OSのフォントサイズを2倍にして上のバーが高くなっても、スマホの閉じたセッションの知らせは上のバーに重ならない", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openLocalShell(page);
  await openLocalShell(page);
  await page.setViewportSize(phone);
  // 上のバーがスマホの組み方に作り直されてから拡大する。
  await expect(terminalTopBar(page)).toBeVisible();
  await enlargeText(page, 2);

  await expectBelow(await closeSessionFromNavigation(page), terminalTopBar(page));
});

test("スマホでリモートセッションを選んでいるあいだ、引き出したナビゲーションの見出しはラベルの下に出る", async ({ page, installation }) => {
  await offerPelican(page);
  await openApplication(page, installation);
  await choosePelican(page);
  await page.setViewportSize(phone);

  await pageTopBar(page).getByRole("button", { name: "Navigation", exact: true }).click();
  const heading = primaryNavigation(page).locator("[data-navigation-heading]");
  await expect(heading).toBeVisible();
  await waitForStillScreen(page);
  expect(await topOf(heading)).toBeGreaterThanOrEqual(await bottomOf(remoteSessionLabel(page)));
});

test("横向きのスマホでリモートセッションを選んでいるあいだ、左のレールは上のバーの下から始まる", async ({ page, installation }) => {
  await offerPelican(page);
  await openApplication(page, installation);
  await choosePelican(page);
  await page.setViewportSize(phoneOnItsSide);

  const rail = page.getByRole("navigation", { name: "Quick navigation" });
  await expect(rail).toBeVisible();
  expect(await topOf(rail)).toBeGreaterThanOrEqual(await bottomOf(pageTopBar(page)));
});

test("スマホでリモートセッションを選んでいるあいだ、鍵の詳細は上のバーの下から始まる", async ({ page, installation }) => {
  execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "pelican", "-f", join(installation.home, ".ssh", "id_pelican")]);
  await offerPelican(page);
  await openApplication(page, installation);
  await choosePelican(page);
  await page.setViewportSize(phone);

  await page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "Menu", exact: true }).click();
  await page.getByRole("link", { name: "Open Keys", exact: true }).click();
  await page.getByRole("button", { name: "id_pelican", exact: true }).click();
  const details = page.getByRole("complementary", { name: "Key details" });
  await expect(details).toBeVisible();
  expect(await topOf(details)).toBeGreaterThanOrEqual(await bottomOf(pageTopBar(page)));
});

test("スマホのターミナルの枠は、上のバーの下の端に出る進み具合の線に接しない", async ({ page, installation }) => {
  // Claude Code が作業中だと報告しているセッション。上のバーの下の端に、進み具合の線が出る。
  await playTerminal(page, "$ claude\r\n", { programStatus: { app: "claude-code", state: "working", version: 1, changedAt: "2026-12-25T00:00:00Z" } });
  await page.setViewportSize(phone);
  await openApplication(page, installation);
  await pageTopBar(page).getByRole("button", { name: "Navigation", exact: true }).click();
  await primaryNavigation(page).getByRole("button", { name: /^pelican/ }).first().click();

  const line = terminalTopBar(page).getByRole("progressbar");
  await expect(line).toBeVisible();
  // 枠は、ターミナルの箱（[data-terminal-host]）を入れている、線と角丸のある要素。
  const card = page.locator("[data-terminal-host]").filter({ visible: true }).locator("xpath=..");
  expect(await topOf(card)).toBeGreaterThan(await bottomOf(line));
});
