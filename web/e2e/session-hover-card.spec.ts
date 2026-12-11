import type { Locator, Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { serveEngineFromThisMachine } from "./support/remoteEngine";
import { terminalKeyboard } from "./support/terminal";

// サイドバーのセッションの行にポインターを置くと出る、中の様子のカード。プログラムの状態は、Claude Code の代わりに
// シェルの printf で OSC 7501 を送って作る。

const reportProgramStatus = (fields: string) => `printf '\\033]7501;${fields}\\033\\\\'`;
const base64Of = (text: string) => Buffer.from(text).toString("base64");
const setTitle = (title: string) => `printf '\\033]0;${title}\\a'`;
// 行には1行に切って出す長さの文。カードでは切らずに全部出す。
// マウスを置いたときにカードが出るまで（0.5秒）より長く待つ。タッチでは、待っても出ないことを確かめる。
const longerThanHoverDelayMs = 800;
const longMessage = "Reading every file under src/terminal and running the unit tests for the session list before the refactor";

test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");

function sidebar(page: Page) {
  return page.getByRole("navigation", { name: "Primary" });
}

function hoverCard(page: Page) {
  return page.locator("[data-session-hover-card]");
}

function sessionRow(page: Page, title: string): Locator {
  return sidebar(page).getByRole("list", { name: "Open sessions" }).getByRole("listitem").filter({ has: page.getByRole("button", { name: title, exact: true }) });
}

async function typeInTerminal(page: Page, line: string) {
  await terminalKeyboard(page).focus();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}

async function openShell(page: Page) {
  const rows = sidebar(page).getByRole("list", { name: "Open sessions" }).getByRole("listitem");
  const before = await rows.count();
  await openLocalShell(page);
  await expect(rows).toHaveCount(before + 1);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/, { timeout: 20_000 });
}

// mirage は作業中と言い、進み具合と長い文を送る。pelican は何も言わない。最後に開いた pelican が選ばれている。
async function openWorkingAndQuietShells(page: Page) {
  await openShell(page);
  await typeInTerminal(page, `${setTitle("mirage")}; ${reportProgramStatus(`state=working:app=claude:progress=40:msg=${base64Of(longMessage)}`)}`);
  await expect(sessionRow(page, "mirage")).toBeVisible({ timeout: 15_000 });
  await openShell(page);
  await typeInTerminal(page, setTitle("pelican"));
  await expect(sessionRow(page, "pelican")).toBeVisible({ timeout: 15_000 });
}

test("行に置くと少し待ってカードを出し、カードへ移っても残し、押すとそのセッションを開く", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openWorkingAndQuietShells(page);
  const mirage = sessionRow(page, "mirage");

  await mirage.getByRole("button", { name: "mirage", exact: true }).hover();
  // すぐには出さない。
  await expect(hoverCard(page)).toHaveCount(0);
  const card = hoverCard(page);
  await expect(card).toBeVisible();
  await expect(card).toContainText("claude");
  await expect(card).toContainText("Working");
  await expect(card.locator("[data-hover-card-message]")).toHaveText(longMessage);
  await expect(card.getByRole("progressbar", { name: "Program progress" })).toHaveAttribute("aria-valuenow", "40");

  // 行の右に出し、画面からはみ出さない。
  const row = (await mirage.boundingBox())!;
  const shown = (await card.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(shown.x).toBeGreaterThanOrEqual(row.x + row.width);
  expect(shown.x + shown.width).toBeLessThanOrEqual(viewport.width);
  expect(shown.y + shown.height).toBeLessThanOrEqual(viewport.height);

  // カードへ移っても消えない。
  await card.hover();
  await expect(card).toBeVisible();
  await expect(card).toContainText(longMessage);

  await card.click();
  await expect(mirage.getByRole("button", { name: "mirage", exact: true })).toHaveAttribute("aria-current", "true");
  await expect(hoverCard(page)).toHaveCount(0);
});

test("作業フォルダは、セッションの名前と同じく、ホームの下を ~ で書く", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openShell(page);
  // シェルが OSC 7 でフォルダを知らせる形にそろえる（Linux では sshc エンジンが /proc から読む）。
  await typeInTerminal(page, `mkdir -p ~/src/api && cd ~/src/api && printf '\\033]7;file://pelican%s\\033\\\\' "$PWD"; ${setTitle("mirage")}`);
  const mirage = sessionRow(page, "mirage");
  await expect(mirage).toBeVisible({ timeout: 15_000 });

  await mirage.getByRole("button", { name: "mirage", exact: true }).hover();
  await expect(hoverCard(page).locator("[data-hover-card-directory]")).toHaveText("~/src/api");
});

test("プログラムの子の記録（サブエージェントなど）を、親の下に並べる", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openShell(page);
  await typeInTerminal(page, [
    setTitle("mirage"),
    reportProgramStatus("state=working:app=claude:id=main"),
    reportProgramStatus(`state=working:id=main/explore:progress=30:title=${base64Of("Explore the repository")}`),
    reportProgramStatus(`state=blocked:kind=permission:id=main/review:msg=${base64Of("Run npm test?")}`),
  ].join("; "));
  await openShell(page);

  await sessionRow(page, "mirage").getByRole("button", { name: "mirage", exact: true }).hover();
  const children = hoverCard(page).getByRole("list", { name: "Subtasks" }).getByRole("listitem");
  await expect(children).toHaveCount(2);
  await expect(children.first()).toContainText("Explore the repository");
  await expect(children.first()).toContainText("30%");
  await expect(children.last()).toContainText("Needs permission");
  await expect(children.last()).toContainText("Run npm test?");
});

test("出ているあいだは別の行へすぐ替え、閉じるボタンから別の行へ移ったときは待つ", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openWorkingAndQuietShells(page);
  const mirage = sessionRow(page, "mirage");
  const pelican = sessionRow(page, "pelican");
  const card = hoverCard(page);

  await mirage.getByRole("button", { name: "mirage", exact: true }).hover();
  await expect(card).toContainText("claude");
  await pelican.getByRole("button", { name: "pelican", exact: true }).hover();
  await expect(card).toHaveCount(1);
  await expect(card.locator("p").first()).toHaveText("pelican");

  // 閉じるボタンに乗るとカードは消え、そこから別の行へ移っても、すぐには出さない。
  await pelican.getByRole("button", { name: /^Close / }).hover();
  await expect(card).toHaveCount(0);
  await mirage.getByRole("button", { name: "mirage", exact: true }).hover();
  await expect(card).toHaveCount(0);
  await expect(card).toContainText("claude");
});

// moveWithin は、ポインターを、行の中で左端の近くから右の名前の上まで動かす。
async function moveWithin(page: Page, row: Locator) {
  const box = (await row.boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + box.height / 2, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
}

test("押した行は、ポインターがその行を離れるまで、行の中で動かしてもカードを出し直さない", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openWorkingAndQuietShells(page);

  const mirage = sessionRow(page, "mirage");
  await mirage.getByRole("button", { name: "mirage", exact: true }).click();
  await moveWithin(page, mirage);
  await page.waitForTimeout(longerThanHoverDelayMs);
  await expect(hoverCard(page)).toHaveCount(0);

  // 状態ごとの並びの行も同じ。
  await sidebar(page).getByRole("button", { name: "Group by status" }).click();
  const working = sidebar(page).getByRole("list", { name: "Working" }).getByRole("listitem");
  await expect(working).toHaveCount(1, { timeout: 15_000 });
  await working.getByRole("button").click();
  await moveWithin(page, working);
  await page.waitForTimeout(longerThanHoverDelayMs);
  await expect(hoverCard(page)).toHaveCount(0);

  // 離れて戻れば、また出す。
  await page.mouse.move(700, 400);
  await working.getByRole("button").hover();
  await expect(hoverCard(page)).toContainText("claude");
});

test("状態ごとの並びでは、ほかのリモートセッションの行にもカードを出し、押すとそのリモートセッションに切り替えて開く", async ({ page, installation }) => {
  // pelican のエンジンの要求は、このマシンのエンジンへ送る。同じセッションが、このマシンと pelican の両方に見える。
  await serveEngineFromThisMachine(page, { alias: "pelican" });
  await openApplication(page, installation);
  await openShell(page);
  await typeInTerminal(page, [
    reportProgramStatus("state=blocked:kind=permission:app=claude:id=main"),
    reportProgramStatus(`state=working:id=main/explore:title=${base64Of("Explore the repository")}`),
  ].join("; "));
  await sidebar(page).getByRole("button", { name: "Group by status" }).click();

  const onPelican = sidebar(page).getByRole("list", { name: "Waiting" }).getByRole("listitem").filter({ hasText: "Main · pelican" });
  await expect(onPelican).toBeVisible({ timeout: 15_000 });
  await onPelican.getByRole("button").hover();
  const card = hoverCard(page);
  await expect(card).toContainText("pelican");
  await expect(card.getByRole("list", { name: "Subtasks" }).getByRole("listitem")).toHaveText([/Explore the repository/]);

  await card.click();
  await expect(sidebar(page).getByRole("button", { name: /^Choose the remote session engine/ })).toContainText("pelican");
  await expect(onPelican.getByRole("button")).toHaveAttribute("aria-current", "true", { timeout: 15_000 });
});

test("キーボードで行にフォーカスするとカードを出し、Esc で閉じる", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openWorkingAndQuietShells(page);
  const mirage = sessionRow(page, "mirage");

  // 行のボタンから［…］へ進み、また戻る。キーボードで付いたフォーカスにだけ出す。
  await mirage.getByRole("button", { name: "mirage", exact: true }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(mirage.getByRole("button", { name: "mirage", exact: true })).toBeFocused();
  await expect(hoverCard(page)).toContainText(longMessage);

  await page.keyboard.press("Escape");
  await expect(hoverCard(page)).toHaveCount(0);
  await expect(mirage.getByRole("button", { name: "mirage", exact: true })).toBeFocused();
});

test.describe("タッチの画面", () => {
  test.use({ hasTouch: true });

  test("指で触れた行にはカードを出さない", async ({ page, installation }) => {
    await openApplication(page, installation);
    await openWorkingAndQuietShells(page);
    const mirage = sessionRow(page, "mirage").getByRole("button", { name: "mirage", exact: true });

    await mirage.tap();
    await expect(mirage).toHaveAttribute("aria-current", "true");
    await page.waitForTimeout(longerThanHoverDelayMs);
    await expect(hoverCard(page)).toHaveCount(0);
  });
});

test("Claude Code のセッションのカードから、その Claude Code のセッション ID をコピーでき、押してもセッションは替わらない", async ({ page, installation, context }) => {
  const conversation = "0f0e0d0c-1111-2222-3333-444455556666";
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // シェルの printf は Claude Code を名乗るだけで、sshc エンジンが番号を読む相手がいないので、番号の答えだけ作る。
  await page.route("**/api/v1/terminal/sessions/*/conversation/id", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ id: conversation }) }));
  await openApplication(page, installation);
  await openShell(page);
  await typeInTerminal(page, `${setTitle("mirage")}; ${reportProgramStatus("state=idle:app=claude-code")}`);
  await expect(sessionRow(page, "mirage")).toBeVisible({ timeout: 15_000 });
  await openShell(page);
  await typeInTerminal(page, setTitle("pelican"));
  await expect(sessionRow(page, "pelican")).toBeVisible({ timeout: 15_000 });
  const mirage = sessionRow(page, "mirage").getByRole("button", { name: "mirage", exact: true });

  await mirage.hover();
  const card = hoverCard(page);
  await card.getByRole("button", { name: "Copy session ID" }).click();
  await expect(card.getByRole("button", { name: "Copied" })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(conversation);
  if (process.env.SSHC_HOVER_CARD_VISUAL_DIR !== undefined) await page.screenshot({ path: `${process.env.SSHC_HOVER_CARD_VISUAL_DIR}/conversation-id-copied.png` });
  // コピーしても、カードは残り、選んでいるセッションは pelican のままである。
  await expect(card).toBeVisible();
  await expect(mirage).not.toHaveAttribute("aria-current", "true");

  // Claude Code でないセッションのカードには、コピーのボタンを出さない。
  await sessionRow(page, "pelican").getByRole("button", { name: "pelican", exact: true }).hover();
  await expect(card).toContainText("pelican");
  await expect(card.getByRole("button", { name: "Copy session ID" })).toHaveCount(0);
});
