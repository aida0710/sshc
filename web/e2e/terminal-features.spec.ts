import { join } from "node:path";
import { expect, openApplication, openSection, openSettingsPage, test, openLocalShell } from "./support/environment";
import { drawnRows, terminalKeyboard, terminalOverviewRuler, terminalScreen, terminalScrollbarSlider } from "./support/terminal";

const visualDirectory = process.env.SSHC_VISUAL_DIR;

async function mockConnectedTerminal(
  page: import("@playwright/test").Page,
  session: Record<string, unknown>,
  output: string,
) {
  await page.route("**/api/v1/terminal/sessions**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/stream")) {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ streamTicket: String(session.id) }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ sessions: [session], maxSessions: 50 }),
    });
  });
  await page.routeWebSocket("**/terminal/stream?**", (socket) => {
    socket.send(Buffer.from(output));
  });
}

test("opens and copies a complete URL from its wrapped continuation", async ({ page, installation, context }) => {
  const url = `https://example.test/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%2Fcallback&state=${"a".repeat(240)}`;
  await page.setViewportSize({ width: 800, height: 720 });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => {
    window.open = (target) => {
      document.documentElement.dataset.openedUrl = String(target);
      return null;
    };
  });
  await mockConnectedTerminal(page, {
    id: "wrapped-link", kind: "shell", workspaceId: "default", title: "sso-login", startedAt: "2026-09-26T00:00:00Z",
    state: "connected", problem: "", forwards: [],
  }, `Open this URL to sign in:\r\n${url}\r\n`);
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  const continuation = drawnRows(page).locator(":scope > div").filter({ hasText: /^a{20,}$/ }).first();
  await expect(continuation).toBeVisible();
  const rowBounds = await continuation.boundingBox();
  if (rowBounds === null) throw new Error("the wrapped row is not visible");
  // xterm's screen receives pointer events above its DOM text rows.
  const clickPosition = { x: rowBounds.x + 25, y: rowBounds.y + rowBounds.height / 2 };
  await page.mouse.click(clickPosition.x, clickPosition.y);
  const actions = page.getByRole("dialog", { name: "Terminal link actions" });
  await expect(actions.getByText(url, { exact: true })).toBeVisible();
  if (visualDirectory !== undefined) {
    await page.screenshot({ path: join(visualDirectory, "terminal-wrapped-url.png"), fullPage: true });
  }
  await actions.getByRole("button", { name: "Copy link" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  await expect(actions).toBeHidden();
  // Re-enter at another cell so xterm refreshes hover after the popover closes.
  const directClickX = clickPosition.x + 30;
  await page.mouse.move(directClickX, clickPosition.y);
  await expect(terminalScreen(page)).toHaveClass(/xterm-cursor-pointer/);
  await page.keyboard.down("Control");
  await page.mouse.click(directClickX, clickPosition.y);
  await page.keyboard.up("Control");
  await expect(page.locator("html")).toHaveAttribute("data-opened-url", url);
});

test("renders the documented non-interactive CLI example", async ({ page, installation }) => {
  const session = {
    id: "cli-production",
    kind: "ssh", workspaceId: "default",
    alias: "production",
    title: "production",
    startedAt: "2026-09-01T00:00:00Z",
    state: "connected",
    problem: "",
    forwards: [],
  };
  await mockConnectedTerminal(
    page,
    session,
    "$ sshc ssh production --non-interactive -- uname -n\r\nproduction\r\n$ ",
  );

  await openApplication(page, installation);
  await openSection(page, "Terminal");
  const terminal = page.getByRole("region", { name: "Terminal for production" });
  await expect(terminal).toContainText("sshc ssh production --non-interactive -- uname -n");
  await expect(terminal).toContainText("production");

  if (visualDirectory !== undefined) {
    await page.screenshot({ path: join(visualDirectory, "cli-example-desktop.png"), fullPage: true });
  }
});

test("keeps what Ctrl+L clears at the prompt in the scrollback", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "Ctrl+L is readline's clear-screen here");
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);

  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await expect(terminal).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  // Fewer lines than the screen holds, so only the clear can move them up.
  await page.keyboard.type("for i in 1 2 3; do echo cleared-line-$((i * 11)); done");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("cleared-line-33", { timeout: 20_000 });

  await page.keyboard.press("Control+L");
  await expect(terminal).not.toContainText("cleared-line-33");
  await terminal.hover();
  await page.mouse.wheel(0, -800);

  await expect(terminal).toContainText("cleared-line-33");
});

test("uses a thin rounded scrollbar for terminal scrollback", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);

  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await expect(terminal).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  await page.keyboard.type("i=1; while [ \"$i\" -le 120 ]; do printf 'scrollback-line-%03d\\n' \"$i\"; i=$((i+1)); done");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("scrollback-line-120", { timeout: 20_000 });

  await terminal.hover();
  await page.mouse.wheel(0, -800);

  const slider = terminalScrollbarSlider(page);
  await expect(slider).toBeVisible();
  const scrollbar = await slider.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      width: style.width,
      radius: style.borderRadius,
    };
  });
  expect(scrollbar).toEqual({
    width: "6px",
    radius: "999px",
  });

  if (visualDirectory !== undefined) {
    await page.screenshot({ path: join(visualDirectory, "terminal-modern-scrollbar-desktop.png"), fullPage: true });
  }
});

test("keeps terminal actions compact and exposes terminal settings", async ({ page, installation }) => {
  await mockConnectedTerminal(
    page,
    {
      id: "terminal-actions",
      kind: "shell", workspaceId: "default",
      title: "docs-shell",
      startedAt: "2026-09-01T00:00:00Z",
      state: "connected",
      problem: "",
      forwards: [],
    },
    "developer@workstation:~$ ",
  );
  await openApplication(page, installation);
  await openSection(page, "Terminal");

  const terminal = page.getByRole("region", { name: "Terminal for docs-shell" });
  await expect(terminal).toBeVisible();
  await expect(terminal.getByRole("button", { name: "Find" })).toBeVisible();
  await terminal.getByRole("button", { name: "More terminal actions" }).click();
  const menu = page.getByRole("menu", { name: "More terminal actions" });
  await expect(menu.getByRole("menuitem", { name: "Quick Commands" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Copy recent terminal context" })).toBeVisible();
  await expect(menu.getByRole("group", { name: "All machines" }).getByRole("menuitemcheckbox", { name: "OSC 52" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Port forwarding" })).toHaveCount(0);

  if (visualDirectory !== undefined) {
    await page.screenshot({ path: join(visualDirectory, "terminal-actions-desktop.png"), fullPage: true });
  }

  await page.keyboard.press("Escape");
  await openSettingsPage(page, "Terminal");
  const settings = page.getByRole("region", { name: "Terminal" });
  await settings.getByRole("tab", { name: "Behaviour", exact: true }).click();
  await expect(settings.getByLabel("Browser scrollback (lines)")).toBeVisible();
  await expect(settings.getByText("Send the JIS ¥ key as backslash")).toBeVisible();

  if (visualDirectory !== undefined) {
    await page.screenshot({ path: join(visualDirectory, "terminal-settings-desktop.png"), fullPage: true });
  }

  // sshc エンジンが読むターミナルの設定は、Sessions のページにある。
  await openSettingsPage(page, "Sessions");
  await expect(page.getByRole("region", { name: "Sessions", exact: true }).getByLabel("Default local shell")).toBeVisible();

  if (visualDirectory !== undefined) {
    await page.screenshot({ path: join(visualDirectory, "terminal-input-settings-desktop.png"), fullPage: true });
  }

  await page.setViewportSize({ width: 360, height: 800 });
  await page.reload();
  await openSection(page, "Terminal");
  await expect(terminal).toBeVisible();
  await terminal.getByRole("button", { name: "More terminal actions" }).click();
  await expect(menu).toBeVisible();

  if (visualDirectory !== undefined) {
    await page.screenshot({ path: join(visualDirectory, "terminal-actions-mobile.png"), fullPage: true });
  }
});

test("opens forwarding management only for an SSH terminal", async ({ page, installation }) => {
  const session = {
    id: "forwarding-preview",
    kind: "ssh", workspaceId: "default",
    alias: "bastion",
    title: "bastion",
    startedAt: "2026-08-30T00:00:00Z",
    state: "connected",
    problem: "",
    forwards: [{
      id: "pf-1",
      kind: "dynamic",
      listen: "127.0.0.1:1080",
      to: "",
      problem: "",
      temporary: true,
    }],
  };
  await page.route("**/api/v1/terminal/sessions", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessions: [session], maxSessions: 50 }) });
      return;
    }
    await route.continue();
  });
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  const terminal = page.getByRole("region", { name: "Terminal for bastion" });
  await expect(terminal).toBeVisible();
  await terminal.getByRole("button", { name: "More terminal actions" }).click();
  await page.getByRole("menu", { name: "More terminal actions" }).getByRole("menuitem", { name: "Port forwarding" }).click();
  const dialog = page.getByRole("dialog", { name: "Port forwarding" });
  await expect(dialog.getByText("socks5://127.0.0.1:1080")).toBeVisible();
  await expect(dialog.getByText(/Listeners use 127\.0\.0\.1 on this device or the SSH server/)).toBeVisible();

  if (visualDirectory !== undefined) {
    await page.screenshot({ path: join(visualDirectory, "port-forwarding-live-desktop.png"), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(visualDirectory, "port-forwarding-live-mobile.png"), fullPage: true });
  }
});

test("draws no bright line beside the scrollbar", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openLocalShell(page);
  const ruler = terminalOverviewRuler(page);
  await expect(ruler).toHaveCount(1);
  // xterm draws the border down the left edge of this canvas, and the canvas is left alone everywhere else.
  const paintedPixels = () => ruler.evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext("2d");
    if (context === null || canvas.width === 0 || canvas.height === 0) return -1;
    const { data } = context.getImageData(0, 0, 1, canvas.height);
    return data.filter((_, index) => index % 4 === 3 && data[index] !== 0).length;
  });
  await expect.poll(paintedPixels).toBe(0);
});

// Quick Commands は sshcエンジンの API で送り、ターミナルの入力を通らない。それでも打ったときと同じく、上へスクロール
// していれば一番下へ戻り、返事の出る最後の行が見える。
test("runs a snippet from Quick Commands and shows its output though the terminal was scrolled up", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openLocalShell(page);
  const rows = drawnRows(page);
  await expect(rows).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  await page.keyboard.type("i=1; while [ \"$i\" -le 120 ]; do printf 'quick-line-%03d\\n' \"$i\"; i=$((i+1)); done");
  await page.keyboard.press("Enter");
  await expect(rows).toContainText("quick-line-120");
  const terminal = page.locator("[data-split-view-pane]");
  await terminal.hover();
  await page.mouse.wheel(0, -4000);
  await expect(rows).not.toContainText("quick-line-120");

  await terminal.getByRole("button", { name: "More terminal actions" }).click();
  await page.getByRole("menuitem", { name: "Quick Commands", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Quick Commands" });
  await panel.getByRole("button", { name: "Add snippet", exact: true }).click();
  await panel.getByRole("textbox", { name: "Snippet name" }).fill("Say done");
  await panel.getByRole("textbox", { name: "Command" }).fill("echo quick-commands-done");
  await panel.getByRole("button", { name: "Save snippet", exact: true }).click();
  await expect(panel.getByText("Snippet saved.")).toBeVisible();
  await panel.getByRole("button", { name: "Preview execution", exact: true }).click();
  await panel.getByRole("button", { name: "Run", exact: true }).click();
  await expect(panel).toBeHidden();

  await expect(rows).toContainText("quick-commands-done");
});

test("adds a snippet with a variable from Quick Commands, and opens it in Snippets to edit", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openLocalShell(page);
  const terminal = page.locator("[data-split-view-pane]");
  await expect(terminal).toHaveCount(1);
  await terminal.getByRole("button", { name: "More terminal actions" }).click();
  await page.getByRole("menuitem", { name: "Quick Commands", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Quick Commands" });

  // ターミナルで何も選んでいないので、コマンドの欄は空で始まり、ここで入力する。
  await panel.getByRole("button", { name: "Add snippet", exact: true }).click();
  await expect(panel.getByRole("textbox", { name: "Command" })).toHaveValue("");
  await panel.getByRole("textbox", { name: "Snippet name" }).fill("Restart unit");
  await panel.getByRole("textbox", { name: "Command" }).fill("systemctl restart {{unit}}");
  await panel.getByRole("button", { name: "Save snippet", exact: true }).click();

  // sshcエンジンがコマンドを受け取った。{{unit}} を変数として定義していなければ断る。
  await expect(panel.getByText("Snippet saved.")).toBeVisible();
  await expect(panel.getByRole("combobox", { name: "Saved snippet" }).locator("option:checked")).toHaveText("Restart unit");

  await panel.getByRole("button", { name: "Edit in Snippets", exact: true }).click();
  await expect(panel).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Restart unit");
  await expect(page.getByRole("textbox", { name: "Command", exact: true })).toHaveValue("systemctl restart {{unit}}");
});
