import { codeField, replaceCodeFieldText } from "./support/codeField";
import type { Page } from "@playwright/test";
import { chooseTheme, expect, openApplication, openLocalShell, openSection, test } from "./support/environment";
import { saveEverything } from "./support/saveBar";
import { drawnRowFont, drawnRows, terminalKeyboard } from "./support/terminal";

function palette(page: Page) {
  return page.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" });
}

// choose finds a command by what it is called and runs it, as a person does: Ctrl+K, a few words and Enter.
async function choose(page: Page, words: string, name: RegExp) {
  await page.keyboard.press("Control+k");
  await palette(page).getByRole("searchbox").fill(words);
  await expect(palette(page).getByRole("option").first()).toHaveAccessibleName(name);
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();
}

// snippets.json is sealed with the Vault key, so the snippet is saved the way a person saves one.
async function saveSnippet(page: Page, name: string, command: string) {
  await openSection(page, "Snippets");
  // With no snippet yet, the empty list offers the same button as the page header; use the header's.
  await page.getByRole("main").locator("header").getByRole("button", { name: "Add snippet", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await replaceCodeFieldText(codeField(page, "Command"), command);
  await saveEverything(page);
}

test("searches hosts, config files and settings from the keyboard", async ({ page, installation }) => {
  await installation.write("conf.d/20-lab.conf", "Host r100\n  HostName 192.0.2.54\n  User aida\n");
  await openApplication(page, installation);
  await saveSnippet(page, "Update packages", "sudo apt update");

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" });
  await expect(palette).toBeVisible();

  const search = palette.getByRole("searchbox");
  await search.fill("r100");
  await expect(palette.getByRole("option", { name: /Connect to r100/ })).toBeVisible();
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/command-palette-host-settings.png`, fullPage: true });
  }
  await palette.getByRole("button", { name: "Open connection settings for r100" }).click();
  await expect(page).toHaveURL(/\/connections\/servers\?path=conf\.d%2F20-lab\.conf&host=r100&panel=basic$/);
  await expect(page.getByRole("heading", { name: "r100", exact: true })).toBeVisible();
  await expect(palette).toBeHidden();

  await page.keyboard.press("Control+k");
  await search.fill("config");
  await expect(palette.getByRole("option", { name: /conf\.d\/20-lab\.conf/ })).toBeVisible();

  await search.fill("apt update");
  await palette.getByRole("option", { name: /Update packages/ }).click();
  await expect(page).toHaveURL(/\/snippets\?snippet=[0-9a-f]{32}$/);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Update packages");

  await page.keyboard.press("Control+k");
  await search.fill("sync");
  await palette.getByRole("option", { name: /Sync/ }).click();
  await expect(page).toHaveURL(/\/sync$/);
  await expect(palette).toBeHidden();

  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" })).toBeVisible();
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/sshc-v0.16.0-command-palette-desktop.png`, fullPage: true });
  }
});

test("opens the palette from the desktop toolbar, and gives the focus back to the button on closing", async ({ page, installation }) => {
  await openApplication(page, installation);
  const button = page.getByRole("button", { name: "Search everything" });
  await button.click();
  const palette = page.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" });
  await expect(palette).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await expect(button).toBeFocused();
});

test("runs the actions of a terminal by name, each with its key beside it, and they act on the terminal shown", async ({ page, installation, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApplication(page, installation);
  await openLocalShell(page);
  const rows = drawnRows(page);
  await expect(rows).toContainText(/[$#%>]/);
  const fontSize = async () => Number.parseFloat((await drawnRowFont(page)).fontSize);
  const before = await fontSize();
  await terminalKeyboard(page).focus();

  await page.keyboard.press("Control+k");
  await palette(page).getByRole("searchbox").fill("larger");
  const larger = palette(page).getByRole("option", { name: /Larger text/ });
  await expect(larger.locator("kbd")).toHaveText("Ctrl+=");
  await larger.click();
  await expect.poll(fontSize).toBe(before + 1);
  await choose(page, "reset text", /Reset text size/);
  await expect.poll(fontSize).toBe(before);

  // The search bar takes the keyboard, from the palette that held it.
  await choose(page, "terminal search", /Terminal search/);
  await expect(page.getByRole("textbox", { name: "Search terminal output" })).toBeFocused();
  await page.keyboard.press("Escape");

  await page.evaluate(() => navigator.clipboard.writeText("echo PASTED:$((6 * 7))"));
  await terminalKeyboard(page).focus();
  await choose(page, "paste", /^Action\s*Paste/);
  // The clipboard is read asynchronously, so Enter waits for the text: pressed first, it runs an empty line.
  await expect(rows).toContainText("echo PASTED:");
  await terminalKeyboard(page).focus();
  await page.keyboard.press("Enter");
  await expect(rows).toContainText("PASTED:42");
});

test("shows the terminal first for an action of the terminal chosen on another page", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openLocalShell(page);
  await expect(drawnRows(page)).toContainText(/[$#%>]/);
  await openSection(page, "Home");

  await choose(page, "terminal search", /Terminal search/);
  await expect(page).toHaveURL(/\/terminal$/);
  await expect(page.getByRole("textbox", { name: "Search terminal output" })).toBeFocused();
});

test("ターミナルを表示しているときにスニペットを選ぶと、画面を移らずに、そのスニペットを選んだクイックコマンドが開く", async ({ page, installation }) => {
  await openApplication(page, installation);
  await saveSnippet(page, "Update packages", "sudo apt update");
  await saveSnippet(page, "Show the uptime", "uptime");

  // ほかの画面では、今までどおり編集する画面を開く。
  await openSection(page, "Home");
  await choose(page, "update packages", /Update packages/);
  await expect(page).toHaveURL(/\/snippets\?snippet=/);

  await openLocalShell(page);
  await expect(drawnRows(page)).toContainText(/[$#%>]/);
  for (const name of ["Update packages", "Show the uptime"]) {
    await choose(page, name, new RegExp(name));
    const quickCommands = page.getByRole("dialog", { name: "Quick Commands" });
    await expect(quickCommands.getByLabel("Saved snippet").locator("option:checked")).toHaveText(name);
    await expect(page).toHaveURL(/\/terminal$/);
    // キーボードの行き先は、消えたパレットでもターミナルでもなく、開いたクイックコマンドである。
    await expect(quickCommands).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(quickCommands).toHaveCount(0);
  }
});

test("splits, opens and closes sessions by name, and offers what needs a session only with one open", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.keyboard.press("Control+k");
  const options = palette(page).getByRole("option");
  // 設定の項目（「分割転送」など）は、セッションが無くても見つかる。ここで見るのは操作だけ。
  const actions = options.filter({ hasNotText: /^Setting/ });
  await palette(page).getByRole("searchbox").fill("split");
  await expect(actions).toHaveCount(0);
  await palette(page).getByRole("searchbox").fill("copy selection");
  await expect(actions).toHaveCount(0);
  await palette(page).getByRole("searchbox").fill("new session");
  await options.first().click();
  await page.getByRole("dialog", { name: "New session" }).getByRole("button", { name: /^Local shell, localhost/ }).click();
  await expect(drawnRows(page)).toContainText(/[$#%>]/);

  await choose(page, "split right", /Split right/);
  await page.getByRole("dialog", { name: "New session on the right" }).getByRole("button", { name: /^Local shell, localhost/ }).click();
  await expect(page.locator("[data-split-view-pane]")).toHaveCount(2);

  await choose(page, "remove from split", /Remove from split view/);
  await expect(page.locator("[data-split-view-pane]")).toHaveCount(1);

  // 動いているシェルは確かめてから閉じ、コマンド検索から戻せる。
  const sessionRows = page.getByRole("list", { name: "Open sessions" }).getByRole("listitem");
  await expect(sessionRows).toHaveCount(2);
  await choose(page, "close session", /Close session/);
  await page.getByRole("dialog", { name: /^Close .+\?$/ }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(sessionRows).toHaveCount(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await choose(page, "reopen closed", /Reopen closed session/);
  await expect(sessionRows).toHaveCount(2);
});

test("shows the terminal when a session chosen on another page goes beside the one shown", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openLocalShell(page);
  await expect(drawnRows(page)).toContainText(/[$#%>]/);
  await openLocalShell(page);
  await openSection(page, "Home");

  await choose(page, "split right", /Split right/);
  await page.getByRole("dialog", { name: "Choose a session to split" }).getByRole("listitem").first().getByRole("button").click();
  await expect(page).toHaveURL(/\/terminal$/);
  await expect(page.locator("[data-split-view-pane]")).toHaveCount(2);
});

test("changes the theme and OSC 52 by name, and says which is in use", async ({ page, installation }) => {
  await openApplication(page, installation);
  await chooseTheme(page, "dark");

  await choose(page, "theme white blue", /Theme: White blue/);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "white-blue");
  await page.keyboard.press("Control+k");
  await palette(page).getByRole("searchbox").fill("theme");
  await expect(palette(page).getByRole("option", { name: /Theme: White blue/ })).toContainText("In use");
  const dark = palette(page).getByRole("option", { name: /Theme: Dark( In use)?$/ });
  await expect(dark).toHaveCount(1);
  await expect(dark).not.toContainText("In use");
  await page.keyboard.press("Escape");

  await choose(page, "osc 52", /Turn OSC 52 on/);
  await page.keyboard.press("Control+k");
  await palette(page).getByRole("searchbox").fill("osc 52");
  await expect(palette(page).getByRole("option").first()).toHaveAccessibleName(/Turn OSC 52 off/);
  await page.keyboard.press("Escape");
  // The settings file is written when the first setting is saved: until then there is nothing to read.
  await expect.poll(async () => {
    const saved = await installation.read("sshc/metadata.json").catch(() => null);
    return saved === null ? undefined : (JSON.parse(saved) as { settings?: { terminal?: { osc52?: boolean } } }).settings?.terminal?.osc52;
  }).toBe(true);
});
