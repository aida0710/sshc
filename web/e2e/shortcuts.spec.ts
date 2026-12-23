import { mkdir } from "node:fs/promises";
import { expect, openApplication, openSection, test, openLocalShell } from "./support/environment";
import { saveEverything } from "./support/saveBar";
import { terminalKeyboard } from "./support/terminal";

test("edits shortcuts, keeps them after reload and uses them in a live terminal", async ({ page, context, installation }) => {
  const frames: string[] = [];
  page.on("websocket", (socket) => socket.on("framesent", ({ payload }) => {
    frames.push(typeof payload === "string" ? payload : payload.toString("utf8"));
  }));
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApplication(page, installation);
  await openSection(page, "Menu");
  await page.getByRole("link", { name: "Open Keyboard shortcuts" }).click();
  await expect(page).toHaveURL(/\/settings\/shortcuts$/);
  async function assign(action: string, chord: string) {
    await page.getByRole("button", { name: `Assign shortcut: ${action}`, exact: true }).click();
    await page.keyboard.press(chord);
  }
  await assign("Command search", "Control+f");
  const commandSearch = page.getByRole("button", { name: "Assign shortcut: Command search", exact: true });
  // 断った理由は、押した欄のすぐ下に出る。一覧の終わりに出すと、画面の外で見えない。
  const conflict = page.getByText("Ctrl+F is already assigned to “Terminal search”.");
  await expect(conflict).toBeInViewport();
  await expect(commandSearch).toHaveAccessibleDescription(/already assigned to “Terminal search”/);
  await page.keyboard.press("Escape");
  await assign("Command search", "Alt+k");
  await assign("Terminal search", "Alt+f");
  await assign("Paste", "Alt+v");
  await assign("Open Home", "Alt+h");
  await expect(page.getByRole("button", { name: "Assign shortcut: Open Home", exact: true })).toHaveText("Alt+H");
  await saveEverything(page);
  await page.reload();
  await expect(page.getByRole("button", { name: "Assign shortcut: Command search", exact: true })).toHaveText("Alt+K");
  if (process.env.SSHC_SHORTCUTS_VISUAL_DIR !== undefined) {
    await mkdir(process.env.SSHC_SHORTCUTS_VISUAL_DIR, { recursive: true });
    await page.screenshot({ path: `${process.env.SSHC_SHORTCUTS_VISUAL_DIR}/shortcuts.png`, fullPage: true });
  }
  await openLocalShell(page);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/);
  await terminalKeyboard(page).focus();
  const beforePalette = frames.length;
  await page.keyboard.press("Alt+k");
  await expect(page.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" })).toBeVisible();
  expect(frames.slice(beforePalette).filter((frame) => frame.includes("\u001bk"))).toEqual([]);
  await page.keyboard.press("Escape");
  await terminalKeyboard(page).focus();
  await page.keyboard.press("Alt+f");
  await expect(page.getByRole("textbox", { name: "Search terminal output" })).toBeVisible();
  await page.getByRole("button", { name: "Close search", exact: true }).click();
  await page.evaluate(() => navigator.clipboard.writeText("echo shortcut-one\necho shortcut-two\n"));
  await terminalKeyboard(page).focus();
  await page.keyboard.press("Alt+v");
  await expect(page.getByRole("textbox", { name: "Edit paste" })).toHaveValue("echo shortcut-one\necho shortcut-two\n");
  // Navigation shortcuts cannot dismiss a confirmation or send its contents.
  await page.keyboard.press("Alt+h");
  await expect(page.getByRole("textbox", { name: "Edit paste" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
  await terminalKeyboard(page).focus();
  await page.keyboard.press("Alt+h");
  await expect(page).toHaveURL(/\/$/);
  await page.keyboard.press("Alt+Shift+ArrowDown");
  await expect(page).toHaveURL(/\/terminal$/);
});

test("Alt+Shift+↓ と Alt+Shift+↑ で、サイドバーの1つ下と1つ上のセッションへ移り、端では何も起こらない", async ({ page, installation }) => {
  const frames: string[] = [];
  page.on("websocket", (socket) => socket.on("framesent", ({ payload }) => {
    frames.push(typeof payload === "string" ? payload : payload.toString("utf8"));
  }));
  await openApplication(page, installation);
  const nav = page.getByRole("navigation", { name: "Primary" });
  await nav.getByRole("button", { name: "New workspace" }).click();
  const naming = page.getByRole("dialog");
  await naming.getByRole("textbox").fill("api");
  await naming.getByRole("button", { name: "Create", exact: true }).click();
  await expect(naming).toBeHidden();
  const rows = nav.getByRole("list", { name: "Open sessions" }).getByRole("listitem");
  const picker = page.getByRole("dialog", { name: "New session" });
  // Main・api・Main の順に開くと、サイドバーでは Main の2つが上、api の1つが下になり、開いた順とは変わる。
  for (const [index, workspace] of ["Main", "api", "Main"].entries()) {
    await nav.getByRole("button", { name: `Open a session in ${workspace}` }).click();
    await picker.getByRole("button", { name: /^Local shell, localhost/ }).click();
    await expect(rows).toHaveCount(index + 1);
  }
  const shown = (index: number) => rows.nth(index).locator('[aria-current="true"]');
  await expect(shown(1)).toBeVisible();
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/);
  await terminalKeyboard(page).focus();

  await page.keyboard.press("Alt+Shift+ArrowUp");
  await expect(shown(0)).toBeVisible();
  await page.keyboard.press("Alt+Shift+ArrowDown");
  await expect(shown(1)).toBeVisible();
  await page.keyboard.press("Alt+Shift+ArrowDown");
  await expect(shown(2)).toBeVisible();

  // いちばん下で押しても、上へ回らず、ターミナルのプログラムにも届かない（xterm.js は ESC [ 1 ; 4 B を送る）。
  await terminalKeyboard(page).focus();
  await page.keyboard.press("Alt+Shift+ArrowDown");
  await page.keyboard.press("Alt+Shift+ArrowUp");
  await expect(shown(1)).toBeVisible();
  expect(frames.filter((frame) => frame.includes("\u001b[1;4"))).toEqual([]);
});

test("keeps Ctrl+F inside Terminal and leaves browser Find available on other pages", async ({ page, installation }) => {
  await page.addInitScript(() => {
    // Observe before application listeners; read cancellation after propagation finishes.
    window.addEventListener("keydown", (event) => {
      if (event.ctrlKey && event.key.toLowerCase() === "f") {
        setTimeout(() => document.documentElement.setAttribute("data-test-find-prevented", String(event.defaultPrevented)), 0);
      }
    }, true);
  });
  await openApplication(page, installation);
  const nav = page.getByRole("navigation", { name: "Primary" });
  await openLocalShell(page);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/);
  async function pressFind(prevented: boolean) {
    await page.evaluate(() => document.documentElement.removeAttribute("data-test-find-prevented"));
    await page.keyboard.press("Control+f");
    await expect(page.locator("html")).toHaveAttribute("data-test-find-prevented", String(prevented));
  }
  // Sidebar focus used to bypass the terminal's handler.
  await nav.getByRole("link", { name: "Home", exact: true }).focus();
  await pressFind(true);
  const search = page.getByRole("textbox", { name: "Search terminal output" });
  await expect(search).toBeFocused();
  await search.fill("retained-query");
  await pressFind(true);
  await expect(search).toHaveValue("retained-query");
  await page.getByRole("button", { name: "Match case", exact: true }).focus();
  await pressFind(true);
  await expect(search).toBeFocused();
  await nav.getByRole("button", { name: "New session", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "New session" });
  await expect(picker).toBeVisible();
  await pressFind(true);
  await expect(search).not.toBeFocused();
  await expect(picker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  await openSection(page, "Home");
  // The shell remains mounted in the background; it must not intercept this key.
  await pressFind(false);
});

test("opens a new session, closes the one shown and reopens it from their shortcuts, asking before it closes an idle shell", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Menu");
  await page.getByRole("link", { name: "Open Keyboard shortcuts" }).click();
  for (const [action, chord, shown] of [["New session", "Alt+n", "Alt+N"], ["Close session", "Alt+w", "Alt+W"], ["Reopen closed session", "Alt+r", "Alt+R"]] as const) {
    await page.getByRole("button", { name: `Assign shortcut: ${action}`, exact: true }).click();
    await page.keyboard.press(chord);
    await expect(page.getByRole("button", { name: `Assign shortcut: ${action}`, exact: true })).toHaveText(shown);
  }
  await saveEverything(page);
  await openLocalShell(page);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/);
  const rows = page.getByRole("list", { name: "Open sessions" }).getByRole("listitem");
  await expect(rows).toHaveCount(1);

  await terminalKeyboard(page).focus();
  await page.keyboard.press("Alt+n");
  const picker = page.getByRole("dialog", { name: "New session" });
  await picker.getByRole("button", { name: /^Local shell, localhost/ }).click();
  await expect(picker).toBeHidden();
  await expect(rows).toHaveCount(2);

  await terminalKeyboard(page).focus();
  await page.keyboard.press("Alt+w");
  await page.getByRole("dialog", { name: /^Close .+\?$/ }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await terminalKeyboard(page).focus();
  await page.keyboard.press("Alt+r");
  await expect(rows).toHaveCount(2);
});
