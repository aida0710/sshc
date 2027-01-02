import { mkdir } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { drawnRows, terminalKeyboard } from "./support/terminal";

// 確かめる見た目を残す場所。指定したときだけ撮る。
const shotDirectory = process.env.SSHC_PROGRAM_TITLE_VISUAL_DIR;

async function shot(page: Page, name: string) {
  if (shotDirectory === undefined) return;
  await mkdir(shotDirectory, { recursive: true });
  await page.screenshot({ path: `${shotDirectory}/${name}.png` });
}

function sessionRows(page: Page) {
  return page.getByRole("navigation", { name: "Primary" }).getByRole("list", { name: "Open sessions" }).getByRole("listitem");
}

async function typeLine(page: Page, line: string) {
  await terminalKeyboard(page).focus();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}

test("セッションの名前が、前面のプログラムとフォルダになり、プログラムが替わると印も替わる", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "the program in front is read from Linux and macOS terminals only");
  await openApplication(page, installation);
  await openLocalShell(page);
  await expect(drawnRows(page)).toContainText(/[$#%>]/, { timeout: 20_000 });
  const row = sessionRows(page).first();
  const header = page.getByRole("region", { name: /^Terminal for / });

  // フォルダを決めて、シェルがプロンプトにいるときの名前を見る。
  await typeLine(page, "cd /tmp");
  await expect(row.locator("[data-program]")).toHaveCount(1, { timeout: 15_000 });
  const shell = await row.locator("[data-program]").getAttribute("data-program");
  await expect(row).toContainText(`${shell} /tmp`, { timeout: 15_000 });
  await expect(row.getByText("/tmp", { exact: true })).toHaveClass(/text-ink-faint/);
  await expect(header.locator(`[data-program="${shell}"]`)).toBeVisible();
  await shot(page, "prompt");

  // 1秒より長く動くコマンドは、その名前になり、印が替わったことを動きで見せる。
  await typeLine(page, "sleep 6");
  await expect(row.locator('[data-program="sleep"]')).toHaveAttribute("data-changed", "", { timeout: 15_000 });
  await expect(row).toContainText("sleep /tmp");
  await shot(page, "running");

  // シェルから付けた名前は、そのまま残る。
  await page.keyboard.press("Control+C");
  await typeLine(page, "printf '\\033]0;deploy checklist\\a'");
  await expect(row).toContainText("deploy checklist", { timeout: 15_000 });
  await expect(row.locator(`[data-program="${shell}"]`)).toBeVisible();
});

// program と directory は sshc エンジンが作る（internal/terminal/program_title.go）。ここでは画面がそれをどう並べるかを、
// いろいろなプログラムで確かめる。
function programSession(index: number, options: { program: string; directory?: string; title?: string; alias?: string }) {
  const generated = options.title === undefined;
  const displayTitle = options.title ?? `${options.program} ${options.directory ?? ""}`.trim();
  return {
    id: `program-${index}`, kind: options.alias === undefined ? "shell" : "ssh", workspaceId: "default",
    ...(options.alias === undefined ? {} : { alias: options.alias }),
    title: displayTitle, startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "", forwards: [],
    presentation: {
      displayTitle, titleSource: generated ? "program" : "terminal", titlePinned: false, program: options.program,
      ...(generated && options.directory !== undefined ? { directory: options.directory } : {}),
    },
  };
}

// serveSessions は、sshc エンジンの一覧の代わりに sessions を答え、どのターミナルにもプロンプトだけを出す。
async function serveSessions(page: Page, sessions: readonly ReturnType<typeof programSession>[]) {
  await page.route("**/api/v1/terminal/sessions**", async (route) => {
    if (new URL(route.request().url()).pathname.endsWith("/stream")) {
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ streamTicket: "program" }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions, maxSessions: 50 }) });
  });
  await page.routeWebSocket("**/terminal/stream?**", (socket) => { socket.send(Buffer.from("$ ")); });
}

test("どのプログラムの行にも、名前の前に印が付き、コマンド検索の結果にも同じ印が出る", async ({ page, installation }) => {
  const sessions = [
    programSession(0, { program: "claude", title: "✳ API認証の修正", alias: "pelican" }),
    programSession(1, { program: "claude", directory: "~/code/storefront", alias: "pelican" }),
    programSession(2, { program: "nvim", directory: "~/code/storefront", alias: "pelican" }),
    programSession(3, { program: "lazygit", directory: "~/code/storefront", alias: "pelican" }),
    programSession(4, { program: "docker", directory: "~/api", alias: "dunlin" }),
    programSession(5, { program: "btop", directory: "~/api", alias: "dunlin" }),
    programSession(6, { program: "yt-dlp", directory: "~/media" }),
    programSession(7, { program: "bash", directory: "~" }),
  ];
  await serveSessions(page, sessions);
  await openApplication(page, installation);

  const rows = sessionRows(page);
  await expect(rows).toHaveCount(sessions.length);
  await expect(rows.nth(1)).toContainText("Claude Code ~/code/storefront");
  await expect(rows.nth(2)).toContainText("Neovim ~/code/storefront");
  for (const [index, session] of sessions.entries()) {
    await expect(rows.nth(index).locator(`[data-program="${session.presentation.program}"]`)).toBeVisible();
  }
  // フォルダの付いた長い名前は、行の幅に収めて「…」で縮める。行が名前の幅まで広がると、一覧が横にずれる。
  const list = page.getByRole("navigation", { name: "Primary" }).getByRole("list", { name: "Open sessions" });
  expect(await list.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await shot(page, "sidebar");

  await page.getByRole("button", { name: "Search everything" }).click();
  const results = page.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" });
  await page.keyboard.type("storefront");
  await expect(results.locator('[data-program="nvim"]')).toBeVisible();
  await shot(page, "palette");
});

test("名前が長くて行とヘッダーに入りきらなくても、名前を縮めて、同じ名前のセッションの番号を残す", async ({ page, installation }) => {
  const directory = `~/code/${"storefront-checkout-components/".repeat(6)}src`;
  const sessions = [programSession(0, { program: "bash", directory }), programSession(1, { program: "bash", directory })];
  await serveSessions(page, sessions);
  await openApplication(page, installation);

  await expect(sessionRows(page)).toHaveCount(sessions.length);
  const second = sessionRows(page).nth(1);
  await second.getByRole("button", { name: `bash ${directory} 2`, exact: true }).click();
  const header = page.getByRole("region", { name: `Terminal for bash ${directory} 2`, exact: true }).locator(".sshc-terminal-header");
  for (const place of [second, header]) {
    const number = place.locator("[data-session-number]");
    await expect(number).toHaveText("2");
    await expect(number).toBeInViewport({ ratio: 1 });
    const name = place.getByText(`bash ${directory}`, { exact: true });
    expect(await name.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
    const [nameBox, numberBox, placeBox] = await Promise.all([name.boundingBox(), number.boundingBox(), place.boundingBox()]);
    expect(numberBox!.x).toBeGreaterThanOrEqual(nameBox!.x + nameBox!.width);
    expect(numberBox!.x + numberBox!.width).toBeLessThanOrEqual(placeBox!.x + placeBox!.width);
  }
  await expect(sessionRows(page).first().locator("[data-session-number]")).toHaveCount(0);
});
