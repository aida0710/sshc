import { clickAndAwait, expect, masterPassword, test, openApplication, sessionStatus, openLocalShell } from "./support/environment";
import { saveEverything } from "./support/saveBar";
import { drawnRowFont, drawnRows, outsideTerminal, reportProgramWorking, screenRect, terminalKeyboard } from "./support/terminal";
import { everySection } from "./support/sectionNavigation";
import { answerNoVPNProfiles } from "./support/vpn";
import { openKeyCreation } from "./support/keys";
import { pressHeight } from "./support/touchTarget";
import { codeField, codeFieldLines } from "./support/codeField";
import { waitForStillScreen } from "./support/screen";


const hosts = "Host alpha\n\tHostName 198.51.100.10\n\nHost bravo\n\tHostName 198.51.100.11\n";

// openSectionOnPhone goes the way a phone does: through the bar at the bottom, and through its Menu for
// the sections the bar does not hold. A terminal covers the bar with its own top bar; Home in the drawer
// brings the bar back.
async function openSectionOnPhone(
  page: import("@playwright/test").Page,
  name: string,
  heading = name,
) {
  await expect(sessionStatus(page)).toContainText("Local session active");
  if (name === "Terminal") {
    await page.evaluate(() => {
      window.history.pushState(null, "", "/terminal");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await expect(page.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible();
    return;
  }
  const bar = page.getByRole("navigation", { name: "Quick navigation" });
  if (await bar.count() === 0) {
    await page.getByRole("button", { name: "Navigation", exact: true }).click();
    await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Home", exact: true }).click();
  }
  const direct = bar.getByRole("link", { name, exact: true });
  if (await direct.count()) {
    await direct.click();
  } else {
    await bar.getByRole("link", { name: "Menu", exact: true }).click();
    await page.getByRole("link", { name: `Open ${name}`, exact: true }).click();
  }
  await expect(page.getByRole("heading", { name: heading, exact: true }).first()).toBeVisible();
}

async function expectNoHorizontalOverflow(page: import("@playwright/test").Page, where: string) {
  const { overflow, culprits } = await page.evaluate(() => {
    const root = document.documentElement;
    const overflow = root.scrollWidth - root.clientWidth;
    if (overflow <= 0) return { overflow, culprits: [] as string[] };

    const limit = root.clientWidth;
    const describe = (element: Element) => {
      const rectangle = element.getBoundingClientRect();
      const identity = [
        element.tagName.toLowerCase(),
        element.id === "" ? "" : `#${element.id}`,
        typeof element.className === "string" && element.className !== ""
          ? `.${element.className.trim().split(/\s+/).join(".")}`
          : "",
      ].join("");
      return `${identity} [${Math.round(rectangle.left)}..${Math.round(rectangle.right)}]`;
    };
    const culprits = [...root.querySelectorAll("*")]
      .filter((element) => {
        const rectangle = element.getBoundingClientRect();
        if (rectangle.width === 0 || rectangle.right <= limit + 0.5) return false;
        return ![...element.children].some(
          (child) => child.getBoundingClientRect().right > limit + 0.5,
        );
      })
      .slice(0, 5)
      .map(describe);
    return { overflow, culprits };
  });
  expect(
    overflow,
    `${where} scrolls sideways at 360px; past the right edge: ${culprits.join(", ") || "nothing measurable"}`,
  ).toBeLessThanOrEqual(0);
}

test("moves from the compact connection browser to detail at 360 pixels", async ({
  page,
  installation,
}) => {
  const entry = await installation.read("config");
  const nas = await installation.read("conf.d/10-home.conf");
  await installation.write(
    "config",
    "# >>> sshc groups (generated). Child groups first: OpenSSH keeps the first value it reads.\n" +
      "# Edit through the UI; lines between these markers are replaced on the next save.\n" +
      "Include connections/home/eu/*.conf\n" +
      "Include connections/home/*.conf\n" +
      "Include groups.sshc.conf\n" +
      "# <<< sshc groups\n" + entry,
  );
  await installation.write("connections/home/nas.conf", nas);
  await installation.write("connections/home/eu/api.conf", "Host eu-api\n\tHostName 198.51.100.21\n\tUser aida\n");
  await installation.write("conf.d/10-home.conf", "");
  await openApplication(page, installation);
  await openSectionOnPhone(page, "Connections");
  const browser = page.getByRole("navigation", { name: "Connections" });
  await expect(browser.getByRole("button", { name: "Group: All" })).toBeVisible();
  await expect(browser.getByRole("region", { name: "home/eu group, 1 connections" })).toBeVisible();
  await expectNoHorizontalOverflow(page, "Connections browser");
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await waitForStillScreen(page);
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-connections-management-mobile-list.png`,
      fullPage: true,
    });
  }

  await browser.getByRole("button", { name: "bastion", exact: true }).click();
  await expect(browser).toBeHidden();
  await expect(page.getByRole("heading", { name: "bastion", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Back to connections" })).toBeVisible();
  await expectNoHorizontalOverflow(page, "Connection detail");

  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await waitForStillScreen(page);
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-connections-management-mobile-detail.png`,
      fullPage: true,
    });
  }

  await page.getByRole("tab", { name: "Advanced" }).click();
  await expect(page.getByRole("region", { name: "Port forwarding" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Other settings" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Discard changes" })).toHaveCount(0);
  await expectNoHorizontalOverflow(page, "Advanced connection editor");
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await waitForStillScreen(page);
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-connections-editor-mobile-advanced.png`,
      fullPage: true,
    });
  }

  await page.getByRole("tab", { name: "Display & terminal" }).click();
  await expect(page.getByRole("tabpanel", { name: "Display & terminal" })).toBeVisible();
  await expect(page.getByLabel("Remote text encoding")).toBeVisible();
  await expectNoHorizontalOverflow(page, "sshc connection editor");
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.getByLabel("Remote text encoding").scrollIntoViewIfNeeded();
    await waitForStillScreen(page);
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-connections-editor-mobile-sshc.png`,
      fullPage: true,
    });
  }

  await page.getByRole("button", { name: "Back to connections" }).click();
  await expect(browser).toBeVisible();
});

test("keeps password setup inside 360 pixels", async ({
  page,
  installation,
}) => {
  await page.goto(installation.url);

  await expect(page.getByText(/cannot be recovered/i)).toBeVisible();
  await expect(page.getByLabel("Theme menu")).toBeVisible();
  await expect(page.getByLabel("Lang menu")).toBeVisible();
  await expectNoHorizontalOverflow(page, "First-run password setup");
  await expectFullyInsideViewport(
    page,
    page.getByRole("button", { name: "Create the vault" }),
    "Create the vault",
  );
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-v0.16.1-vault-create-dark-mobile.png`,
      fullPage: true,
    });
    await page.getByLabel("Theme menu").selectOption("light");
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-v0.16.1-vault-create-light-mobile.png`,
      fullPage: true,
    });
    await page.getByLabel("Theme menu").selectOption("dark");
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-v0.16.1-vault-create-dark-desktop.png`,
      fullPage: true,
    });
    await page.getByLabel("Theme menu").selectOption("light");
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-v0.16.1-vault-create-light-desktop.png`,
      fullPage: true,
    });
    await page.getByLabel("Theme menu").selectOption("dark");
    await page.setViewportSize({ width: 360, height: 800 });
  }

  await page.getByLabel("Master password", { exact: true }).fill(masterPassword);
  await page.getByLabel("Confirm master password", { exact: true }).fill(masterPassword);
  await page.getByRole("button", { name: "Create the vault" }).click();
  await expect(sessionStatus(page)).toContainText("Local session active");
  await openSectionOnPhone(page, "Account passwords", "Account passwords");
  await page.getByRole("button", { name: "Lock sshc" }).click();

  await expect(page.getByText("Enter your master password to unlock sshc.")).toBeVisible();
  await expectNoHorizontalOverflow(page, "Existing-vault password screen");
  await expectFullyInsideViewport(page, page.getByRole("button", { name: "Open" }), "Open sshc");
});

test("explains an older vault with both schema versions on mobile", async ({ page, installation }) => {
  await page.addInitScript(() => window.localStorage.setItem("sshc.language", "ja"));
  await page.route("**/api/v1/passwords", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        exists: true,
        unlocked: false,
        aliases: [],
        dedicatedKeyPassphrases: [],
      }),
    });
  });
  await page.route("**/api/v1/passwords/unlock", async (route) => {
    await route.fulfill({
      status: 409,
      contentType: "application/problem+json",
      body: JSON.stringify({
        code: "vault_schema_older",
        message: "request rejected",
        currentVersion: 3,
        requiredVersion: 4,
      }),
    });
  });

  await page.goto(installation.url);
  await page.getByLabel("マスターパスワード", { exact: true }).fill(masterPassword);
  await page.getByRole("button", { name: "ロックを解除" }).click();

  await expect(page.getByRole("alert")).toContainText(
    "Vaultのバージョンが古いです（必要なバージョン：4、現在：3）。",
  );
  await expect(page.getByRole("button", { name: "互換性のあるVaultを復元" })).toBeVisible();
  await expectNoHorizontalOverflow(page, "古い vault の復旧画面");

  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-v0.15.3-vault-version-mobile.png`,
      fullPage: true,
    });
  }
});

test("reports a completed vault migration with both versions on mobile", async ({ page, installation }) => {
  await page.addInitScript(() => window.localStorage.setItem("sshc.language", "ja"));
  await page.goto(installation.url);
  await page.getByLabel("マスターパスワード", { exact: true }).fill(masterPassword);
  await page.getByLabel("マスターパスワード（確認）", { exact: true }).fill(masterPassword);
  await page.getByRole("button", { name: "Vaultを作成" }).click();
  await expect(page.getByText(/ローカルセッション稼働中/).first()).toBeAttached();

  await page.goto(new URL("/vault/passwords", installation.url).toString());
  await page.getByRole("button", { name: "Vaultをロック" }).click();
  const unlocked = await page.evaluate(async (passphrase) => {
    const csrf = window.sessionStorage.getItem("sshc.session.csrf") ?? "";
    const response = await fetch("/api/v1/passwords/unlock", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-SSHC-CSRF": csrf },
      body: JSON.stringify({ passphrase }),
    });
    if (!response.ok) throw new Error(`direct unlock failed with ${response.status}`);
    return response.json() as Promise<Record<string, unknown>>;
  }, masterPassword);
  await page.route("**/api/v1/passwords/unlock", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ...unlocked, migratedFromVersion: 4, migratedToVersion: 5 }),
    });
  });
  await page.getByLabel("マスターパスワード", { exact: true }).fill(masterPassword);
  await page.getByRole("button", { name: "ロックを解除" }).click();

  await expect(page.getByText("Vaultをバージョン4から5へ安全に更新しました。")).toBeVisible();
  await expectNoHorizontalOverflow(page, "vault migration notice");
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-v0.15.3-vault-migration-mobile.png`,
      fullPage: true,
    });
  }
});

test("shows the version beside the brand in the mobile drawer", async ({ page, installation }) => {
  await page.route("**/api/v1/update", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ current: process.env.SSHC_VISUAL_VERSION ?? "test", available: false }),
    });
  });
  await openApplication(page, installation);
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    // 読み込み中の枠ではなく、読み終えた Home を撮る。
    await expect(page.locator("[data-loading-placeholder]")).toHaveCount(0);
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/sshc-v0.16.2-mobile-home-dark.png`, fullPage: true });
  }
  await page.getByRole("button", { name: "Navigation", exact: true }).click();

  const navigation = page.getByRole("navigation", { name: "Primary" });
  const brandMark = navigation.locator("[data-sshc-brand-mark]");
  await expect(brandMark).toBeVisible();
  await expect(brandMark).toHaveAttribute("viewBox", "0 0 512 512");
  await expect(navigation).not.toContainText(">_");
  const version = navigation.locator("[data-navigation-heading]").getByRole("link", { name: /^Version / });
  await expect(version).toBeVisible();
  const status = navigation.locator("[data-session-status-badge]");
  const [versionBox, statusBox] = await Promise.all([version.boundingBox(), status.boundingBox()]);
  expect(versionBox).not.toBeNull();
  expect(statusBox).not.toBeNull();
  if (versionBox !== null && statusBox !== null) {
    expect(Math.abs(versionBox.y + versionBox.height / 2 - statusBox.y - statusBox.height / 2)).toBeLessThanOrEqual(1);
  }

  // The bar at the bottom holds the other sections and Menu, so the drawer links only Home.
  await expect(navigation.getByRole("list", { name: "Start" }).getByRole("link")).toHaveText(["Home"]);
  await expect(navigation.getByRole("link", { name: "Menu", exact: true })).toHaveCount(0);
  const home = navigation.getByRole("link", { name: "Home", exact: true });
  // The first workspace of the tree sits right under Home; its sessions and
  // the new session button follow it.
  const localShell = navigation.getByRole("button", { name: /^Main/ });
  const [homeBox, shellBox] = await Promise.all([home.boundingBox(), localShell.boundingBox()]);
  expect(homeBox).not.toBeNull();
  expect(shellBox).not.toBeNull();
  if (homeBox !== null && shellBox !== null) {
    // The workspace tree's rows are 36px on a phone, so that more sessions fit; Home keeps 44px.
    expect(shellBox.height).toBeGreaterThanOrEqual(36);
    expect(homeBox.height).toBeGreaterThanOrEqual(44);
    // Between them sit only the Workspaces heading and its actions button.
    expect(shellBox.y - (homeBox.y + homeBox.height)).toBeLessThanOrEqual(96);
  }
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/sshc-v0.16.2-mobile-drawer-dark.png`, fullPage: true });
  }
});

test("uses established product names in the Japanese navigation", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.evaluate(() => window.localStorage.setItem("sshc.language", "ja"));
  await page.reload();
  await expect(sessionStatus(page)).toContainText("ローカルセッション稼働中");

  const quickConnect = page.getByRole("region", { name: "クイック接続", exact: true });
  await expect(quickConnect).toBeVisible();
  await expect(quickConnect).not.toContainText(">_");

  // A phone holds the sections in the bar at the bottom; the drawer links only Home.
  const bar = page.getByRole("navigation", { name: "クイックナビゲーション" });
  for (const section of ["Home", "Connections", "SFTP", "Menu"]) {
    await expect(bar.getByRole("link", { name: section, exact: true })).toBeVisible();
  }
  await page.getByRole("button", { name: "ナビゲーション", exact: true }).click();
  const navigation = page.getByRole("navigation", { name: "メインナビゲーション" });

  await expect(navigation.getByRole("link", { name: "Home", exact: true })).toBeVisible();
  await expect(navigation.getByText("Workspaces", { exact: true })).toBeVisible();
  await expect(navigation.getByRole("button", { name: "新しいセッション", exact: true })).toBeVisible();
  await expect(navigation.getByRole("tab")).toHaveCount(0);
  await page.locator("[data-navigation-backdrop]").click({ position: { x: 340, y: 200 } });
  await bar.getByRole("link", { name: "Menu", exact: true }).click();

  for (const group of ["Configuration", "Security", "Vault", "Settings", "Tools"]) {
    await expect(page.getByRole("heading", { name: group, exact: true })).toBeVisible();
  }
  for (const section of [
    "SSH Config",
    "SSH Keys",
    "Known Hosts",
    "Remote Keys",
    "Diagnostics",
    "Account passwords",
    "Key passphrases",
    "OTP",
    "Snippets",
    "General",
    "Terminal",
    "Notifications",
    "Vault",
    "Machines",
    "Open connections",
    "Sync",
    "History",
  ]) {
    await expect(page.getByRole("link", { name: `${section}を開く`, exact: true })).toBeVisible();
  }
  await expectNoHorizontalOverflow(page, "Japanese navigation");

  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-japanese-navigation-mobile.png`,
      fullPage: true,
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(navigation).toBeVisible();
    await expectNoHorizontalOverflow(page, "Japanese desktop navigation");
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-japanese-navigation-desktop.png`,
      fullPage: true,
    });
  }
});

test("keeps quick connection actions inside the viewport on mobile", async ({ page, installation }) => {
  await installation.write("conf.d/20-lab.conf", hosts);
  await openApplication(page, installation);

  const trigger = page.getByRole("button", { name: "Actions for alpha" });
  await trigger.click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();

  const [triggerBox, menuBox] = await Promise.all([trigger.boundingBox(), menu.boundingBox()]);
  expect(triggerBox).not.toBeNull();
  expect(menuBox).not.toBeNull();
  if (triggerBox !== null && menuBox !== null) {
    expect(menuBox.y).toBeGreaterThanOrEqual(0);
    expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(page.viewportSize()?.height ?? 0);
    expect(menuBox.x).toBeGreaterThanOrEqual(0);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);
  }
  const settings = menu.getByRole("menuitem", { name: "Open connection settings" });
  const connect = menu.getByRole("menuitem", { name: "Connect", exact: true });
  await expect(settings).toBeInViewport();
  await expect(connect).toBeInViewport();
  await expect(settings).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(connect).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(settings).toBeFocused();
});

test("shows the session status badge in the mobile navigation", async ({ page, installation }) => {
  await openApplication(page, installation);

  await expect(sessionStatus(page)).toContainText("Local session active");
  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await expect(
    page.getByRole("navigation", { name: "Primary" }).locator("[data-session-status-badge]"),
  ).toHaveCount(1);
});

test("keeps mobile navigation and display controls predictable at 360 and 390 pixels", async ({ page, installation }) => {
  await openApplication(page, installation);

  const primaryNavigation = page.getByRole("navigation", { name: "Primary" });
  await expect(primaryNavigation).not.toBeInViewport();
  await expect(page.locator("[data-app-header]")).toHaveCSS("height", "48px");
  await expect(page.locator("[data-app-header]")).toHaveCSS("position", "sticky");

  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await expect(primaryNavigation).toBeInViewport();
  await page.locator("[data-navigation-backdrop]").click({ position: { x: 340, y: 200 } });
  await expect(primaryNavigation).not.toBeInViewport();

  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await expect(primaryNavigation).toBeInViewport();
  await expect(primaryNavigation.getByRole("button", { name: "Search everything" })).toBeVisible();
  await primaryNavigation.getByRole("button", { name: "Search everything" }).click();
  const palette = page.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" });
  await expect(palette).toBeVisible();
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/sshc-v0.16.0-command-palette-mobile.png`, fullPage: true });
  }
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await expect(page.getByRole("button", { name: "Navigation", exact: true })).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "Menu", exact: true }).click();
  const menu = page.getByRole("region", { name: "Menu" });
  await expect(menu.getByRole("heading", { name: "Preferences" })).toBeVisible();
  await expect(menu.getByLabel("Theme")).toHaveCount(0);
  await expect(menu.getByLabel("Language")).toBeVisible();
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    if (process.env.SSHC_VISUAL_LOCALE === "ja") {
      await menu.getByLabel("Language").selectOption("ja");
      await page.evaluate(async () => { await document.fonts.ready; });
    }
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/display-settings-mobile${process.env.SSHC_VISUAL_LOCALE === "ja" ? "-ja" : ""}.png`,
      fullPage: true,
    });
  }
  await expectNoHorizontalOverflow(page, "Mobile header at 390px");
});

test("keeps the Config structure aligned while scrolling on mobile", async ({ page, installation }) => {
  await installation.write("conf.d/20-lab.conf", hosts);
  await openApplication(page, installation);

  await openSectionOnPhone(page, "Connections", "Connections");
  await page.evaluate(() => window.localStorage.setItem("sshc.language", "ja"));
  await page.reload();
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/sshc-connections-mobile-groups-only.png`, fullPage: true });
  }

  await page.goto(new URL("/config", page.url()).href);
  // A phone shows the Include hierarchy first, and the chosen file in its place, as Connections does.
  await expect(page.getByRole("heading", { name: "Include階層", exact: true })).toBeVisible();
  const file = page.getByRole("button", { name: "conf.d/20-lab.conf" });
  const alignment = await file.evaluate((button) => {
    const icon = button.querySelector("[data-config-node-icon]");
    const content = icon?.nextElementSibling;
    if (icon === null || icon === undefined || content === null || content === undefined) return null;
    const iconBox = icon.getBoundingClientRect();
    const contentBox = content.getBoundingClientRect();
    return Math.abs((iconBox.top + iconBox.height / 2) - (contentBox.top + contentBox.height / 2));
  });
  expect(alignment).not.toBeNull();
  expect(alignment!).toBeLessThanOrEqual(2);

  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/sshc-config-mobile-list.png`, fullPage: true });
  }

  await file.click();
  const backToFiles = page.getByRole("button", { name: "ファイル一覧", exact: true });
  await expect(backToFiles).toBeVisible();
  const editor = codeField(page, /ファイル本文.*conf\.d\/20-lab\.conf/);
  await expect(codeFieldLines(editor)).toContainText("Host alpha");
  await expectNoHorizontalOverflow(page, "Config file on a phone");

  const appHeader = page.locator("[data-app-header]");
  await expect(appHeader).toHaveCSS("position", "sticky");
  const before = await appHeader.boundingBox();
  await editor.evaluate((element) => {
    let ancestor = element.parentElement;
    while (ancestor !== null && getComputedStyle(ancestor).overflowY !== "auto") ancestor = ancestor.parentElement;
    if (ancestor !== null) ancestor.scrollTop = ancestor.scrollHeight;
  });
  await expect.poll(async () => (await appHeader.boundingBox())?.y).toBe(before?.y);

  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/sshc-config-mobile-sticky.png`, fullPage: true });
  }

  await backToFiles.click();
  await expect(file).toBeVisible();
});

test("keeps every section inside 360 pixels", async ({ page, installation }) => {
  await installation.write("conf.d/20-lab.conf", hosts);
  await installation.write(
    "sshc/recent-connections.json",
    JSON.stringify({
      schemaVersion: 1,
      entries: [{ alias: "bastion", lastConnectedAt: "2026-08-24T15:30:00Z" }],
    }),
  );
  await page.route("**/api/v1/sync", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        configured: false,
        keyConfigured: false,
        locked: false,
        auto: { enabled: false, phase: "idle" },
        synced: false,
        direction: "both",
      }),
    });
  });
  await answerNoVPNProfiles(page);
  await openApplication(page, installation);
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page, "Home");
  await expectNothingCutOff(page, "Home");
  const layout = page.getByRole("group", { name: "Connection layout" });
  await expectFullyInsideViewport(
    page,
    layout.getByRole("button", { name: "Panels" }),
    "Panel layout option",
  );
  await expectFullyInsideViewport(
    page,
    layout.getByRole("button", { name: "List" }),
    "List layout option",
  );
  await expectFullyInsideViewport(
    page,
    page.getByRole("button", { name: "Actions for bastion" }),
    "Recent connection actions",
  );
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-home-quick-access-mobile.png`,
      fullPage: true,
    });
  }

  for (const section of everySection) {
    await openSectionOnPhone(page, section.navigation, section.heading);
    await expectNoHorizontalOverflow(page, section.navigation);
    await expectNothingCutOff(page, section.navigation);
    await expectIconsCentered(page, section.navigation);
    if (section.navigation === "Known Hosts") {
      // On a phone each key is a two-line row; deleting is in its "…".
      await expectFullyInsideViewport(
        page,
        page.getByRole("button", { name: /^Actions for / }).first(),
        "Known Hosts actions",
      );
    }
  }
});

async function expectFullyInsideViewport(
  page: import("@playwright/test").Page,
  locator: import("@playwright/test").Locator,
  name: string,
) {
  const box = await locator.boundingBox();
  expect(box, `${name} is not rendered`).not.toBeNull();
  const viewport = page.viewportSize();
  expect(viewport, `${name}: viewport is unavailable`).not.toBeNull();
  expect(box!.x, `${name}: left edge`).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${name}: right edge`).toBeLessThanOrEqual(viewport!.width);
}

// A button that holds only an icon must keep the icon in its middle when the
// phone's 44-pixel minimum or a grid makes it wider than the icon.
async function expectIconsCentered(page: import("@playwright/test").Page, where: string) {
  const offCentre = await page.evaluate(() => {
    const out: string[] = [];
    for (const element of Array.from(document.querySelectorAll<HTMLElement>("button, [role='button'], a[href]"))) {
      const icons = element.querySelectorAll("svg");
      if (icons.length !== 1 || (element.textContent ?? "").trim() !== "") continue;
      const box = element.getBoundingClientRect();
      const icon = icons[0]!.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || icon.width === 0) continue;
      const style = getComputedStyle(element);
      const left = box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
      const right = box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
      const top = box.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop);
      const bottom = box.bottom - parseFloat(style.borderBottomWidth) - parseFloat(style.paddingBottom);
      const across = (icon.left + icon.right) / 2 - (left + right) / 2;
      const down = (icon.top + icon.bottom) / 2 - (top + bottom) / 2;
      if (Math.abs(across) <= 1.5 && Math.abs(down) <= 1.5) continue;
      out.push(`"${element.getAttribute("aria-label") ?? element.tagName.toLowerCase()}" ${across.toFixed(1)},${down.toFixed(1)}px`);
    }
    return out;
  });
  expect(offCentre, `${where}: アイコンがボタンの中央にない`).toEqual([]);
}

async function expectNothingCutOff(page: import("@playwright/test").Page, where: string) {
  const escaped = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    const drawer = document.querySelector("nav");
    const out: string[] = [];
    for (const element of Array.from(
      document.querySelectorAll("input, select, button, a[href], textarea"),
    )) {
      if (drawer?.contains(element) === true) continue;
      if (element.closest("table") !== null) continue;
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      if (box.right <= limit + 1) continue;
      const name =
        element.getAttribute("aria-label") ??
        element.textContent?.trim().slice(0, 24) ??
        element.tagName.toLowerCase();
      out.push(
        `${element.tagName.toLowerCase()} "${name}" → ${box.left.toFixed(0)}..${box.right.toFixed(0)} (面は 0..${limit})`,
      );
    }
    return out;
  });
  expect(escaped, `${where}: 面からはみ出した操作がある`).toEqual([]);
}

test("keeps Menu in mobile history after opening SSH Config", async ({ page, installation }) => {
  await openApplication(page, installation);

  // The closed drawer is intentionally inert and excluded from accessibility.
  const drawer = page.getByRole("navigation", { name: "Primary", includeHidden: true });
  const hamburger = page.getByRole("button", { name: "Navigation", exact: true });

  const restingLeft = await drawer.evaluate((element) => element.getBoundingClientRect().left);
  expect(restingLeft).toBeLessThan(0);

  // Menu is in the bar at the bottom, not in the drawer.
  await page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "Menu", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Open Config", exact: true }).click();

  await expect(page.getByRole("heading", { name: "Configuration files", exact: true })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/menu$/);
  await expect(page.getByRole("heading", { name: "Menu", exact: true })).toBeVisible();

  // A link in the drawer closes it as it goes.
  await hamburger.click();
  await expect(hamburger).toHaveAttribute("aria-expanded", "true");
  await drawer.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page).toHaveURL(new URL("/", installation.url).toString());
  await expect(hamburger).toHaveAttribute("aria-expanded", "false");
  await expect
    .poll(() => drawer.evaluate((element) => element.getBoundingClientRect().left))
    .toBeLessThan(0);
});

test("keeps key actions in the list and opens private material in a modal", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSectionOnPhone(page, "Keys");
  await openKeyCreation(page);
  await page.getByLabel("File name").fill("id_keys_layout");
  await page.getByLabel(/Create without a passphrase/).check();
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  const table = page.getByRole("table", { name: "Files classified by content and permissions" });
  const privateRow = table.getByRole("row", { name: /id_keys_layout\b/ }).first();
  // Choosing the key opens its details over the page; Escape hands focus back to the top bar's toggle.
  await privateRow.getByRole("button", { name: "id_keys_layout", exact: true }).click();
  const inspector = page.getByRole("complementary", { name: "Key details" });
  await expect(inspector).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(inspector).toBeHidden();
  await expect(page.getByRole("button", { name: "Show Key details", exact: true })).toBeFocused();

  // The row's actions open from its "…" menu, inside the screen.
  await privateRow.getByRole("button", { name: "Actions for id_keys_layout" }).click();
  const management = page.getByRole("menu");
  await expect(management).toBeVisible();
  await expectFullyInsideViewport(page, management, "Key management actions");

  await management.getByRole("menuitem", { name: "Show private key" }).click();
  const confirmation = page.getByRole("dialog");
  await expect(confirmation).toHaveAttribute("aria-modal", "true");
  await expect(confirmation.locator("xpath=ancestor::table")).toHaveCount(0);
  await expectNoHorizontalOverflow(page, "Private-key confirmation");
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/sshc-keys-private-modal-mobile.png`, fullPage: true });
  }
  await confirmation.getByRole("button", { name: "Close" }).click();

  await privateRow.getByRole("button", { name: "Actions for id_keys_layout" }).click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Show public key" }).click();
  const publicKey = page.getByLabel("Public key");
  await expect(publicKey.locator("xpath=ancestor::table")).toHaveCount(1);
  await expectNoHorizontalOverflow(page, "Public-key content");
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await table.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/sshc-keys-public-inline-mobile.png` });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(table).toBeVisible();
    await table.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/sshc-keys-inline-desktop.png` });
  }
});

test("the place to press a key's name reaches over the row's padding", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSectionOnPhone(page, "Keys");
  await openKeyCreation(page);
  await page.getByLabel("File name").fill("id_keys_reach");
  await page.getByLabel(/Create without a passphrase/).check();
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  const name = page.getByRole("table", { name: "Files classified by content and permissions" }).getByRole("button", { name: "id_keys_reach", exact: true }).first();
  await name.evaluate((element) => element.scrollIntoView({ block: "center" }));
  expect((await name.boundingBox())!.height).toBeLessThan(30);
  expect(await pressHeight(name)).toBeGreaterThanOrEqual(44);
});

test("the preview of the key bar shows every key, each as large as a finger", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "Menu", exact: true }).click();
  await page.getByRole("link", { name: "Open Key bar" }).click();
  const order = page.getByRole("group", { name: "Keys always shown" });
  await order.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const viewportWidth = page.viewportSize()!.width;
  for (const key of await order.getByRole("button").all()) {
    const box = (await key.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(viewportWidth);
  }
});

test("lets the connection detail replace the list and hands back a way out", async ({
  page,
  installation,
}) => {
  await installation.write("conf.d/20-lab.conf", hosts);
  await openApplication(page, installation);
  await openSectionOnPhone(page, "Connections");

  const tree = page.getByRole("navigation", { name: "Connections" });
  await expect(tree.getByRole("button", { name: "alpha", exact: true })).toBeVisible();

  await tree.getByRole("button", { name: "alpha", exact: true }).click();

  await expect(tree).toBeHidden();
  const back = page.getByRole("button", { name: "Back to connections" });
  await expect(back).toBeVisible();

  await back.click();
  await expect(tree).toBeVisible();
});

test("sends a real control character from the on-screen keys", async ({ page, installation }) => {
  test.skip(
    process.platform === "win32",
    "on-screen keys are a touch affordance; make e2e on Linux or macOS covers this path",
  );
  await openApplication(page, installation);

  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await openLocalShell(page);

  const screen = page.getByRole("region", { name: /^Terminal for / });
  await expect(screen).toBeVisible();
  await expect(screen).toContainText(/[$#%>]/, { timeout: 20_000 });

  await terminalKeyboard(page).focus();
  await page.keyboard.type("sleep 60");
  await page.keyboard.press("Enter");

  const keys = page.getByLabel("On-screen keys");
  await expect(keys).toBeVisible();
  await keys.getByRole("button", { name: "Ctrl", exact: true }).click();
  await terminalKeyboard(page).focus();
  await page.keyboard.type("c");

  await page.keyboard.type('echo the-shell-"came"-back');
  await page.keyboard.press("Enter");
  await expect(screen).toContainText("the-shell-came-back", { timeout: 20_000 });

  const rows = drawnRows(page);
  await terminalKeyboard(page).focus();
  await page.keyboard.type(": zzq");
  await page.keyboard.press("Enter");
  await expect(rows).toContainText("zzq", { timeout: 20_000 });

  await keys.getByRole("button", { name: "Up arrow", exact: true }).click();
  await expect
    .poll(async () => (await rows.innerText()).split("zzq").length - 1, {
      timeout: 20_000,
    })
    .toBeGreaterThanOrEqual(2);
});

test("keeps Ctrl held after a double tap until it is tapped again", async ({ page, installation }) => {
  test.skip(
    process.platform === "win32",
    "on-screen keys are a touch affordance; make e2e on Linux or macOS covers this path",
  );
  await openApplication(page, installation);

  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await openLocalShell(page);

  const rows = drawnRows(page);
  await expect(rows).toContainText(/[$#%>]/, { timeout: 20_000 });
  const keys = page.getByLabel("On-screen keys");
  await keys.getByRole("button", { name: "Ctrl", exact: true }).dblclick();
  const locked = keys.getByRole("button", { name: "Ctrl (locked)", exact: true });
  await expect(locked).toHaveAttribute("aria-pressed", "true");

  // Two Ctrl keys in a row: Ctrl+U clears the line, and Ctrl stays for Ctrl+L.
  await terminalKeyboard(page).focus();
  await page.keyboard.type("u");
  await page.keyboard.type("l");
  await expect(locked).toBeVisible();

  await locked.click();
  await expect(keys.getByRole("button", { name: "Ctrl", exact: true })).toHaveAttribute("aria-pressed", "false");
  await terminalKeyboard(page).focus();
  await page.keyboard.type("echo ctrl-$((40+2))");
  await page.keyboard.press("Enter");
  await expect(rows).toContainText("ctrl-42", { timeout: 20_000 });
});

test("arranges the key bar in the settings, and the terminal's bar follows it", async ({ page, installation }) => {
  test.skip(
    process.platform === "win32",
    "on-screen keys are a touch affordance; make e2e on Linux or macOS covers this path",
  );
  await openApplication(page, installation);
  await page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "Menu", exact: true }).click();
  await page.getByRole("link", { name: "Open Key bar" }).click();

  // Editing the default layout makes a key bar of one's own: F5 goes after the selected Esc.
  const order = page.getByRole("group", { name: "Keys always shown" });
  await order.getByRole("button", { name: "Esc", exact: true }).click();
  await page.getByRole("group", { name: "Function keys" }).getByRole("button", { name: "F5", exact: true }).click();
  await expect(order.getByRole("button", { name: "F5", exact: true })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Make a key" }).click();
  const making = page.getByRole("dialog", { name: "Your own key" });
  await making.getByLabel("Text on the key").fill("hi");
  await making.getByLabel("What it sends").fill("echo keybar-$((40+2))");
  await making.getByLabel("Press Enter after sending").check();
  await making.getByRole("button", { name: "Add", exact: true }).click();
  await expect(order.getByRole("button", { name: "hi", exact: true })).toBeVisible();
  await saveEverything(page);
  await expect(page.getByRole("combobox", { name: "Key order" }).locator("option:checked")).toHaveText("My key order");

  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await openLocalShell(page);
  const rows = drawnRows(page);
  await expect(rows).toContainText(/[$#%>]/, { timeout: 20_000 });
  const keys = page.getByLabel("On-screen keys");
  await keys.getByRole("button", { name: "hi", exact: true }).click();
  await expect(rows).toContainText("keybar-42", { timeout: 20_000 });

  // F5 reaches the program as the key itself: cat -v prints what it read.
  await terminalKeyboard(page).focus();
  await page.keyboard.type("cat -v");
  await page.keyboard.press("Enter");
  await keys.getByRole("button", { name: "F5", exact: true }).click();
  await terminalKeyboard(page).focus();
  await page.keyboard.press("Enter");
  await expect(rows).toContainText("^[[15~", { timeout: 20_000 });
  await keys.getByRole("button", { name: "Ctrl+C", exact: true }).click();
});

test("offers a key bar for Claude Code, whose keys reach the program as the keys themselves", async ({ page, installation }) => {
  test.skip(
    process.platform === "win32",
    "on-screen keys are a touch affordance; make e2e on Linux or macOS covers this path",
  );
  await openApplication(page, installation);
  await page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "Menu", exact: true }).click();
  await page.getByRole("link", { name: "Open Key bar" }).click();

  const preset = page.getByRole("combobox", { name: "Key order" });
  await preset.selectOption({ label: "Claude Code" });
  const order = page.getByRole("group", { name: "Keys always shown" });
  await expect(order.getByRole("button", { name: "Shift+Tab", exact: true })).toBeVisible();

  // The choice is kept in the settings: it is there after a reload.
  await saveEverything(page);
  await page.reload();
  await expect(preset.locator("option:checked")).toHaveText("Claude Code");

  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await openLocalShell(page);
  const rows = drawnRows(page);
  await expect(rows).toContainText(/[$#%>]/, { timeout: 20_000 });
  const keys = page.getByLabel("On-screen keys");
  await terminalKeyboard(page).focus();
  await page.keyboard.type("cat -v");
  await page.keyboard.press("Enter");
  await keys.getByRole("button", { name: "Shift+Tab", exact: true }).click();
  await keys.getByRole("button", { name: "/", exact: true }).click();
  await keys.getByRole("button", { name: "@", exact: true }).click();
  await keys.getByRole("button", { name: "Enter", exact: true }).click();
  await expect(rows).toContainText("^[[Z/@", { timeout: 20_000 });
  await keys.getByRole("button", { name: "Ctrl+C", exact: true }).click();
});

test("puts the arrow joystick and Shift on the key bar, and the joystick held up repeats the up arrow", async ({ page, installation }) => {
  test.skip(
    process.platform === "win32",
    "on-screen keys are a touch affordance; make e2e on Linux or macOS covers this path",
  );
  await openApplication(page, installation);
  await page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "Menu", exact: true }).click();
  await page.getByRole("link", { name: "Open Key bar" }).click();

  const order = page.getByRole("group", { name: "Keys always shown" });
  await order.getByRole("button", { name: "Esc", exact: true }).click();
  await page.getByRole("group", { name: "Editing and moving" }).getByRole("button", { name: "Arrow joystick", exact: true }).click();
  await page.getByRole("group", { name: "Input and modifiers" }).getByRole("button", { name: "Shift", exact: true }).click();
  await expect(order.getByRole("button", { name: "Arrow joystick", exact: true })).toBeVisible();
  // 上下のリピート速度は、設定のプリセットに保存され、読み直しても残る。
  await page.getByRole("slider", { name: "Up and down speed" }).fill("12");
  await saveEverything(page);
  await page.reload();
  await expect(page.getByRole("slider", { name: "Up and down speed" })).toHaveValue("12");

  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await openLocalShell(page);
  const rows = drawnRows(page);
  await expect(rows).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  await page.keyboard.type("cat -v");
  await page.keyboard.press("Enter");

  // 押したまま上へ倒すと、上の矢印を送り続ける。ターミナルは打った矢印を ^[[A と返して見せる。
  const keys = page.getByLabel("On-screen keys");
  const joystick = (await keys.getByRole("button", { name: "Arrow joystick", exact: true }).boundingBox())!;
  const center = { x: joystick.x + joystick.width / 2, y: joystick.y + joystick.height / 2 };
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x, center.y - 30, { steps: 5 });
  await expect(page.locator("[data-joystick-dial]")).toBeVisible();
  await expect.poll(async () => ((await rows.allTextContents()).join("").match(/\^\[\[A/g) ?? []).length, { timeout: 10_000 })
    .toBeGreaterThanOrEqual(3);
  await page.mouse.up();
  await expect(page.locator("[data-joystick-dial]")).toBeHidden();

  // Shift を1回たたいてから右へはじくと、Shift を付けた右の矢印を1回だけ送る。
  await keys.getByRole("button", { name: "Shift", exact: true }).click();
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 30, center.y, { steps: 2 });
  await page.mouse.up();
  await expect(rows).toContainText("^[[1;2C", { timeout: 20_000 });
  await expect(keys.getByRole("button", { name: "Shift", exact: true })).toHaveAttribute("aria-pressed", "false");
  await keys.getByRole("button", { name: "Ctrl+C", exact: true }).click();
});

test("types straight into the terminal after the direct input key, with the text box hidden, and back", async ({ page, installation }) => {
  test.skip(
    process.platform === "win32",
    "on-screen keys are a touch affordance; make e2e on Linux or macOS covers this path",
  );
  await openApplication(page, installation);
  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await openLocalShell(page);
  const rows = drawnRows(page);
  await expect(rows).toContainText(/[$#%>]/, { timeout: 20_000 });

  const field = page.getByRole("textbox", { name: "Text to send to the terminal" });
  const toggle = page.getByLabel("On-screen keys").getByRole("button", { name: "Type into the terminal", exact: true });
  await expect(field).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(field).toHaveCount(0);

  await terminalKeyboard(page).focus();
  await page.keyboard.type("echo direct-$((3*7))");
  await page.keyboard.press("Enter");
  await expect(rows).toContainText("direct-21", { timeout: 20_000 });

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(field).toBeVisible();
});

test("an arrow key at the end of the phone's text box stays in the box", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await openLocalShell(page);
  const field = page.getByRole("textbox", { name: "Text to send to the terminal" });
  await field.fill("make test");
  // Android は、欄が使わなかった矢印キーで、隣の送信ボタンへフォーカスを移す。PC の Chromium はそうしないので、
  // キーの既定の動きが止められたことで確かめる。
  await page.evaluate(() => {
    window.addEventListener("keydown", (event) => document.body.setAttribute("data-last-key-kept", String(event.defaultPrevented)));
  });

  await field.press("ArrowRight");
  await expect(page.locator("body")).toHaveAttribute("data-last-key-kept", "true");
  await expect(field).toBeFocused();

  await field.press("ArrowLeft");
  await expect(page.locator("body")).toHaveAttribute("data-last-key-kept", "false");
});

test("sends what was typed in the phone's text box to the shell and empties the box", async ({ page, installation }) => {
  await openApplication(page, installation);

  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await openLocalShell(page);

  const rows = drawnRows(page);
  await expect(rows).toContainText(/[$#%>]/, { timeout: 20_000 });
  const field = page.getByRole("textbox", { name: "Text to send to the terminal" });
  await field.fill("echo composer-$((20+6))");
  await page.getByRole("button", { name: "Send", exact: true }).click();

  // The shell ran the line, so Enter followed the text.
  await expect(rows).toContainText("composer-26", { timeout: 20_000 });
  await expect(field).toHaveValue("");
});

test("lays a selectable layer over the terminal, outside the element that blocks it", async ({
  page,
  installation,
}) => {
  await openApplication(page, installation);

  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await openLocalShell(page);

  const rows = drawnRows(page);
  await expect(rows).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  await page.keyboard.type("echo zzq");
  await page.keyboard.press("Enter");
  await expect(rows).toContainText("zzq", { timeout: 20_000 });

  const overlay = page.locator(".sshc-select-overlay");
  await expect(overlay).toHaveCount(1);

  expect(await outsideTerminal(overlay)).toBe(true);
  await expect.poll(async () => (await overlay.textContent()) ?? "").toContain("zzq");

  const screen = await screenRect(page);
  const shape = await page.evaluate((face) => {
    const layer = document.querySelector(".sshc-select-overlay")!.getBoundingClientRect();
    return {
      dx: Math.abs(layer.x - face.x),
      dy: Math.abs(layer.y - face.y),
      dw: Math.abs(layer.width - face.width),
      dh: Math.abs(layer.height - face.height),
    };
  }, screen);
  expect(shape.dx).toBeLessThanOrEqual(1);
  expect(shape.dy).toBeLessThanOrEqual(1);
  expect(shape.dw).toBeLessThanOrEqual(1);
  expect(shape.dh).toBeLessThanOrEqual(1);

  const source = await drawnRowFont(page);
  const metrics = await page.evaluate((drawn) => {
    const layer = getComputedStyle(document.querySelector(".sshc-select-overlay")!);
    return {
      sameFamily: layer.fontFamily === drawn.fontFamily,
      sameSize: layer.fontSize === drawn.fontSize,
      colour: layer.color,
    };
  }, source);
  expect(metrics.sameFamily).toBe(true);
  expect(metrics.sameSize).toBe(true);
  expect(metrics.colour).toBe("rgba(0, 0, 0, 0)");
  // 層の字の間隔は、字が画面のマスに重なるように層が決める（cellAlignedRows.ts）。字の位置で比べる。
  const leftOfWord = (root: import("@playwright/test").Locator) => root.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node !== null; node = walker.nextNode() as Text | null) {
      const at = node.data.indexOf("zzq");
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at + 2);
      range.setEnd(node, at + 3);
      return range.getBoundingClientRect().left;
    }
    return null;
  });
  const drawnLeft = await leftOfWord(rows.first());
  const laidLeft = await leftOfWord(overlay);
  expect(drawnLeft).not.toBeNull();
  expect(Math.abs(laidLeft! - drawnLeft!)).toBeLessThanOrEqual(1);

  const selected = await page.evaluate(() => {
    const layer = document.querySelector(".sshc-select-overlay")!;
    const range = document.createRange();
    range.selectNodeContents(layer);
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    return selection.toString();
  });
  expect(selected).toContain("zzq");
});

test("asks before closing a session whose program is working, in the middle of the screen and not inside the drawer", async ({
  page,
  installation,
}) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);

  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Primary" });
  await openLocalShell(page);
  await expect(drawnRows(page)).toContainText(/[$#%>]/, { timeout: 20_000 });
  // 確かめるのは、作業中のプログラムがあるセッションを閉じるときだけである。
  await reportProgramWorking(page);

  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await nav.getByRole("button", { name: /^Close / }).first().click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();

  const measured = await dialog.evaluate((node) => {
    const box = (node as HTMLElement).getBoundingClientRect();
    return {
      insideDrawer: (node as HTMLElement).closest("nav") !== null,
      left: box.left,
      right: box.right,
      width: box.width,
      viewport: document.documentElement.clientWidth,
    };
  });

  expect(measured.insideDrawer).toBe(false);
  expect(measured.left).toBeGreaterThanOrEqual(0);
  expect(measured.right).toBeLessThanOrEqual(measured.viewport);
  expect(measured.width).toBeGreaterThan(288);

  await expect(dialog.getByRole("button", { name: /Keep|open/i })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /Close/i })).toBeVisible();
});

test("keeps the icons of the terminal and its search bar in the middle of their buttons", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await expect(screen).toContainText(/[$#%>]/, { timeout: 20_000 });
  await expectIconsCentered(page, "Terminal");

  await screen.getByRole("button", { name: "More terminal actions" }).click();
  await page.getByRole("menuitem", { name: "Find" }).click();
  await expect(screen.getByRole("textbox", { name: "Search terminal output" })).toBeVisible();
  await expectIconsCentered(page, "Terminal search");
});

test("two fingers pinch the text of the terminal, not the page", async ({ page, installation }) => {
  await openApplication(page, installation);

  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await openLocalShell(page);
  await expect(drawnRows(page)).toContainText(/[$#%>]/, { timeout: 20_000 });
  const before = Number.parseFloat((await drawnRowFont(page)).fontSize);

  // Two fingers move apart through real touch events, from 80px apart to 160px.
  const screen = await screenRect(page);
  const middle = { x: screen.x + screen.width / 2, y: screen.y + screen.height / 2 };
  const client = await page.context().newCDPSession(page);
  const fingers = (gap: number) => [{ x: middle.x - gap / 2, y: middle.y, id: 1 }, { x: middle.x + gap / 2, y: middle.y, id: 2 }];
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(80) });
  for (let gap = 90; gap <= 160; gap += 10) {
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(gap) });
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await client.detach();

  await expect.poll(async () => Number.parseFloat((await drawnRowFont(page)).fontSize)).toBe(Math.min(32, before * 2));
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1);

  // A phone draws at the same size as a PC until a preset says otherwise.
  expect(before).toBe(13);
  // The tip says the new size, and its reset goes back to the settings' size without taking the focus, which
  // would open the keyboard.
  const tip = page.getByRole("status").filter({ hasText: `${before * 2}px` });
  await expect(tip).toBeVisible();
  const focused = () => page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120));
  const focusedBefore = await focused();
  await tip.getByRole("button", { name: "Reset" }).tap();
  await expect.poll(async () => Number.parseFloat((await drawnRowFont(page)).fontSize)).toBe(before);
  await expect(page.getByRole("status").filter({ hasText: `${before}px` })).toBeVisible();
  expect(await focused()).toBe(focusedBefore);
});

test("with no session open, Terminal in the bottom bar shows Home, and a connection tapped there opens its terminal", async ({ page, installation }) => {
  await openApplication(page, installation);
  await expect(page.getByRole("heading", { name: "Home" })).toBeVisible();
  await page.getByRole("navigation", { name: "Quick navigation", exact: true }).getByRole("link", { name: "Terminal", exact: true }).click();
  await expect(page.getByRole("list", { name: "Available connections" })).toBeVisible();
  await expect(page).toHaveURL(/\/$/u);

  await page.getByRole("list", { name: "Available connections" }).getByRole("listitem").filter({ hasText: "bastion" }).getByText("bastion", { exact: true }).tap();
  await expect(page.getByRole("region", { name: /^Terminal for / })).toBeVisible();
  await expect(page).toHaveURL(/\/terminal$/u);
});
