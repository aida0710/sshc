import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, masterPassword, openApplication, openSection, test } from "./support/environment";
import { markTerminal, terminalKeyboard } from "./support/terminal";
import { chooseEngine, engineSwitcher, mirageSession, openShellOnR100, serveTwoRemoteMachines, silenceMirage } from "./support/twoRemoteMachines";

// リモートセッションを切り替えて戻る途中で、開いていたものが失われないことを確かめる。

// longRoundTripMs は、海外のサーバーのような往復の長い回線で、一覧が届くまでの間。
const longRoundTripMs = 300;

// remoteSessionLabel は、画面の上の端に出す、リモートセッションのラベルである。
const remoteSessionLabel = (page: Page) => page.locator("[data-remote-session-frame]");
const panes = (page: Page) => page.locator("[data-split-view-pane]");

// delaySessionLists は、r100 のセッションの一覧が届くまでに、往復の長い回線と同じ間を空ける。
async function delaySessionLists(page: Page, delayMs: number) {
  await page.route("**/api/v1/terminal/sessions", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return route.continue();
  });
}

const disconnectionModal = (page: Page) => page.getByRole("dialog", { name: "Could not connect to r100 over SSH" });

// refuseSessionListsOfR100 は、r100 のセッションの一覧を、接続先に届かなかったものとして断る。
async function refuseSessionListsOfR100(page: Page) {
  await page.route("**/api/v1/terminal/sessions", (route) => route.fulfill({
    status: 502, contentType: "application/problem+json",
    json: { code: "remote_engine_connect_failed", message: "request rejected", reason: "connect_timed_out", waitedSeconds: 15 },
  }));
}

// splitWithDuplicate は、1つだけ出ているセッションを複製して、右に並べる。
async function splitWithDuplicate(page: Page) {
  await panes(page).getByRole("button", { name: "More terminal actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Show in split view on the right", exact: true }).click();
  await page.getByRole("dialog", { name: "New session on the right" }).getByRole("button", { name: /^Duplicate session/ }).click();
  await expect(panes(page)).toHaveCount(2);
}

test("相手が答える前に元の接続先へ戻しても、分割表示とターミナルが残る", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  await splitWithDuplicate(page);

  await silenceMirage(page);
  await delaySessionLists(page, longRoundTripMs);
  await chooseEngine(page, "mirage");
  const listed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/terminal/sessions" && response.request().method() === "GET");
  await chooseEngine(page, "r100");
  await listed;

  await expect(panes(page)).toHaveCount(2);
  await expect(page).toHaveURL(/\/terminal$/);
});

test("戻ったリモートセッションに届かなくても、つながれば、分割表示が元の配置で残っている", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  await splitWithDuplicate(page);
  await chooseEngine(page, "mirage");
  await refuseSessionListsOfR100(page);
  await chooseEngine(page, "r100");
  await expect(disconnectionModal(page)).toBeVisible();
  await expect(panes(page)).toHaveCount(2);

  await page.unroute("**/api/v1/terminal/sessions");
  await expect(disconnectionModal(page)).toHaveCount(0);
  await expect(panes(page)).toHaveCount(2);
});

test("セッションの無いlocalhostを経由して戻っても、リモートセッションのターミナルは作り直さない", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  const mark = await markTerminal(page, "r100-terminal");

  // r100 の一覧はこのマシンのエンジンが答えるので、localhost にはセッションが無いと答えて分ける。
  await page.route("**/api/v1/terminal/sessions", (route) => route.fulfill({ json: { sessions: [], maxSessions: 50 } }));
  await chooseEngine(page, "localhost");
  await expect(page.getByRole("region", { name: "Home", exact: true })).toBeVisible();
  await page.unroute("**/api/v1/terminal/sessions");
  await chooseEngine(page, "r100");
  await openSection(page, "Terminal");

  await expect(mark).toBeVisible();
});

// slowListMs は、一覧が届くまでに打ち終えて、届く前に確かめられるだけの間。
const slowListMs = 2_000;
const typedFile = "typed-after-switch.txt";

test("切り替えてすぐ打った文字は、一覧が届く前でも、開いていたセッションに全部届く", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  await chooseEngine(page, "mirage");
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText("mirage$");

  await delaySessionLists(page, slowListMs);
  const listed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/terminal/sessions" && response.request().method() === "GET");
  // 2番目が r100（先頭は localhost）。
  await page.keyboard.press("Control+2");
  await page.keyboard.type(`echo abcdefghijklmnopqrst > ${typedFile}`);
  await page.keyboard.press("Enter");

  await expect.poll(() => readFile(join(installation.home, typedFile), "utf8").catch(() => ""), { timeout: slowListMs * 0.75 }).toBe("abcdefghijklmnopqrst\n");
  await listed;
  await expect(terminalKeyboard(page)).toBeFocused();
});

// holdSessionLists は、このマシンのエンジンが答えるセッションの一覧（localhost と r100）を、返した関数を呼ぶまで届けない。
async function holdSessionLists(page: Page): Promise<() => void> {
  let release = () => {};
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/v1/terminal/sessions", async (route) => {
    if (route.request().method() === "GET") await released;
    return route.continue();
  });
  return release;
}

const waitingPanel = (page: Page) => page.getByRole("heading", { name: /^(Waiting for the sshc engine on|Connecting to) r100/ });

test("前に開いていたターミナルに戻るときは、一覧が遅れてもターミナルを覆わず、打った文字と答えが見える", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  await chooseEngine(page, "mirage");
  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await expect(terminal).toContainText("mirage$");
  const release = await holdSessionLists(page);
  await chooseEngine(page, "r100");
  await expect(engineSwitcher(page)).toContainText("Connecting");
  await expect(remoteSessionLabel(page)).toHaveText("Connecting: r100");

  await page.keyboard.type("echo shown-$((40 + 2))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("shown-42");
  await expect(waitingPanel(page)).toHaveCount(0);
  await expect(engineSwitcher(page)).toContainText("Connecting");

  release();
  await expect(engineSwitcher(page)).not.toContainText("Connecting");
  await expect(remoteSessionLabel(page)).toHaveText("Remote session: r100");
  await expect(terminal).toContainText("shown-42");
});

for (const [device, viewport] of [["PC", { width: 1280, height: 800 }], ["スマホ", { width: 412, height: 842 }]] as const) {
  test(`${device}で、前に開いていたリモートセッションに戻ったときに届かなければ、前のターミナルを後ろに残して、モーダルで知らせる`, async ({ page, installation }) => {
    await serveTwoRemoteMachines(page);
    await openApplication(page, installation);
    await openShellOnR100(page);
    await page.keyboard.type("echo left-$((40 + 2))");
    await page.keyboard.press("Enter");
    const terminal = page.getByRole("region", { name: /^Terminal for / });
    await expect(terminal).toContainText("left-42");
    const mark = await markTerminal(page, "r100-terminal");
    await chooseEngine(page, "mirage");
    await expect(terminal).toContainText("mirage$");

    await refuseSessionListsOfR100(page);
    await chooseEngine(page, "r100");
    await page.setViewportSize(viewport);
    await expect(disconnectionModal(page)).toBeVisible();
    await expect(mark).toBeVisible();
    await expect(terminal).toContainText("left-42");
    await expect(page.getByRole("navigation", { name: "Quick navigation", exact: true })).toHaveCount(0);

    await page.unroute("**/api/v1/terminal/sessions");
    await expect(disconnectionModal(page)).toHaveCount(0);
    await expect(mark).toBeVisible();
    if (device === "スマホ") {
      await page.getByRole("textbox", { name: "Text to send to the terminal", exact: true }).fill("echo back-$((40 + 2))");
      await page.getByRole("button", { name: "Send", exact: true }).click();
    } else {
      await page.keyboard.type("echo back-$((40 + 2))");
      await page.keyboard.press("Enter");
    }
    await expect(terminal).toContainText("back-42");
  });
}

test("スマホで前に開いていたターミナルに戻るときは、一覧が遅れても、ターミナルの上のバーと入力欄だけを出す", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  await chooseEngine(page, "mirage");
  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await expect(terminal).toContainText("mirage$");
  const release = await holdSessionLists(page);
  await page.setViewportSize({ width: 412, height: 842 });
  const openNavigation = page.getByRole("button", { name: "Navigation", exact: true });
  await openNavigation.click();
  await engineSwitcher(page).click();
  await page.getByRole("list", { name: "Engines", exact: true }).getByRole("button", { name: /^r100/ }).click();
  await expect(engineSwitcher(page)).toHaveCount(0);
  await openNavigation.first().click();
  await expect(engineSwitcher(page)).toContainText("Connecting");
  await page.keyboard.press("Escape");
  await expect(engineSwitcher(page)).toHaveCount(0);
  // サイドバーを閉じていても、待っていることが分かる。
  await expect(remoteSessionLabel(page)).toHaveText("Connecting: r100");

  // アプリのヘッダーが重なると［ナビゲーション］が2つになり、下のタブが重なると入力欄を押せない。
  await expect(openNavigation).toHaveCount(1);
  await expect(page.getByRole("navigation", { name: "Quick navigation", exact: true })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Text to send to the terminal", exact: true }).fill("echo shown-$((40 + 2))");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(terminal).toContainText("shown-42");
  await expect(waitingPanel(page)).toHaveCount(0);
  release();
});

test("前に開いていたセッションへセッションの履歴で戻るときは、一覧が遅れても、そのまま打てて見える", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  await chooseEngine(page, "mirage");
  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await expect(terminal).toContainText("mirage$");
  const release = await holdSessionLists(page);
  await page.keyboard.press("Control+Alt+ArrowLeft");
  await expect(engineSwitcher(page)).toContainText("Connecting");

  await page.keyboard.type("echo shown-$((40 + 2))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("shown-42");
  await expect(waitingPanel(page)).toHaveCount(0);
  release();
});

test("スマホで新しいセッションが開くのを待つあいだは、待っていることの下にターミナルを残さず、ほかの画面へ移れる", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  await page.route("**/api/v1/terminal/sessions", (route) => route.request().method() === "POST" ? new Promise(() => {}) : route.fallback());
  await page.setViewportSize({ width: 412, height: 842 });
  const composer = page.getByRole("textbox", { name: "Text to send to the terminal", exact: true });
  await expect(composer).toBeVisible();
  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "New session", exact: true }).click();
  await page.getByRole("dialog", { name: "New session" }).getByRole("button", { name: /^Local shell, r100/ }).click();

  await expect(waitingPanel(page)).toBeVisible();
  await expect(composer).toBeHidden();
  await page.getByRole("navigation", { name: "Quick navigation", exact: true }).getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.getByRole("region", { name: "Home", exact: true })).toBeVisible();
});

// holdThenRefuseNewSession は、r100 で新しいセッションを開き、答えを待たせる。返す関数を呼ぶと、開けなかったものとして断る。
async function holdThenRefuseNewSession(page: Page): Promise<() => void> {
  let refuse = () => {};
  const refused = new Promise<void>((resolve) => { refuse = resolve; });
  await page.route("**/api/v1/terminal/sessions", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await refused;
    return route.fulfill({ status: 500, contentType: "application/problem+json", json: { code: "internal_error", title: "Internal error", status: 500 } });
  });
  await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "New session", exact: true }).click();
  await page.getByRole("dialog", { name: "New session" }).getByRole("button", { name: /^Local shell, r100/ }).click();
  return refuse;
}

test("新しいセッションを待たせたあとに開けなかったときは、前から開いていたターミナルにそのまま打てる", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  const refuse = await holdThenRefuseNewSession(page);
  await expect(waitingPanel(page)).toBeVisible();
  refuse();
  await expect(waitingPanel(page)).toHaveCount(0);

  await page.keyboard.type("echo shown-$((40 + 2))");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText("shown-42");
});

// focusWhenWaitingPanelGoes は、待っていることのパネルが消えた時点でフォーカスのある要素の名前を返す。消えたのを見てから
// 調べると、遅れて戻ったフォーカスと見分けられないので、ページの中で、消した変更が届いたときに読む。
async function focusWhenWaitingPanelGoes(page: Page): Promise<() => Promise<string | null>> {
  const panel = await waitingPanel(page).elementHandle();
  const focused = await page.evaluateHandle((heading) => {
    const record: { name: string | null } = { name: null };
    const observer = new MutationObserver(() => {
      if (heading?.isConnected) return;
      observer.disconnect();
      record.name = document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName ?? null;
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return record;
  }, panel);
  return () => focused.evaluate((record) => record.name);
}

test("新しいセッションを開けずに待っていることのパネルが消えたときには、もう前のターミナルにフォーカスがある", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  const refuse = await holdThenRefuseNewSession(page);
  await expect(waitingPanel(page)).toBeVisible();
  const focusedThen = await focusWhenWaitingPanelGoes(page);
  refuse();
  await expect(waitingPanel(page)).toHaveCount(0);
  expect(await focusedThen()).toBe(await terminalKeyboard(page).getAttribute("aria-label"));
});

test("前に開いていたターミナルが無いリモートセッションでは、一覧が遅れると、待っていることをターミナルの領域に出す", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await chooseEngine(page, "mirage");
  await openSection(page, "Terminal");
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText("mirage$");
  const release = await holdSessionLists(page);
  await chooseEngine(page, "r100");
  await expect(waitingPanel(page)).toBeVisible();
  release();
  await expect(waitingPanel(page)).toHaveCount(0);
});

test("ほかのリモートセッションのセッションを開くときは、そのセッションが出るまで、前に開いていたターミナルに打たせない", async ({ page, installation }) => {
  const mirage = await serveTwoRemoteMachines(page);
  const other = { ...mirageSession, id: "mirage-other", title: "mirage-other" };
  await page.route("**/api/v1/engines/mirage/terminal/sessions", (route) => route.fulfill({ json: { sessions: [mirageSession, other], maxSessions: 50 } }));
  await page.route("**/api/v1/engines", (route) => route.fulfill({
    json: { engines: [{ id: "r100", alias: "r100", connected: true }, { id: "mirage", alias: "mirage", connected: true }] },
  }));
  await openApplication(page, installation);
  await chooseEngine(page, "mirage");
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText("mirage$");
  await openShellOnR100(page);
  const navigation = page.getByRole("navigation", { name: "Primary" });
  await navigation.getByRole("button", { name: "Group by status", exact: true }).click();
  const otherRow = navigation.getByRole("button", { name: "mirage-other", exact: true });
  await expect(otherRow).toBeVisible({ timeout: 20_000 });

  await page.route("**/api/v1/engines/mirage/terminal/sessions", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, slowListMs));
    await route.fulfill({ json: { sessions: [mirageSession, other], maxSessions: 50 } });
  });
  await otherRow.click();
  await page.keyboard.type("not for mirage-session");
  await expect(page.locator("[data-split-view-pane]")).toHaveAttribute("data-split-view-pane", other.id, { timeout: 10_000 });
  expect(mirage.typed()).toBe("");
});

test("ロックを解除しても、選んでいないリモートセッションのターミナルには、選ぶまでつながない", async ({ page, installation }) => {
  const mirage = await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  await chooseEngine(page, "mirage");
  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await expect(terminal).toContainText("mirage$");
  await chooseEngine(page, "r100");

  const other = await page.context().newPage();
  await other.goto(new URL("/", installation.url).href);
  await openSection(other, "Account passwords");
  await other.getByRole("button", { name: "Lock sshc", exact: true }).click();
  await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
  await other.close();
  mirage.requests.length = 0;
  await page.getByLabel("Master password", { exact: true }).fill(masterPassword);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(terminal).toContainText(/[$#%>]/, { timeout: 20_000 });
  expect(mirage.requests.filter((request) => request.endsWith("/stream"))).toEqual([]);
});

test("Homeで、選んでいるリモートセッションの番号のキーを押すと、ターミナルが出てそのまま打てる", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  await openSection(page, "Home");
  await expect(page.getByRole("region", { name: "Home", exact: true })).toBeVisible();

  await page.keyboard.press("Control+2");
  await expect(page.getByRole("region", { name: /^Terminal for / })).toBeVisible();
  await expect(terminalKeyboard(page)).toBeFocused();
});
