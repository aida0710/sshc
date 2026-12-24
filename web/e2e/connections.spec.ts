import { codeField, replaceCodeFieldLine } from "./support/codeField";
import { chooseConnectionAction } from "./support/connections";
import { clickAndAwait, expect, masterPassword, openSection, test, openApplication } from "./support/environment";
import { metadataSchemaVersion } from "./support/settings";
import type { Page } from "@playwright/test";
import { createGroups } from "./support/groups";
import { openKeyCreation } from "./support/keys";
import { waitForStillScreen } from "./support/screen";

async function openBastion(page: Page, url: string) {
  await openApplication(page, { url });
  await openSection(page, "Connections");
  await page
    .getByRole("navigation", { name: "Connections" })
    .getByRole("button", { name: "bastion", exact: true })
    .click();
  await expect(page.getByRole("tablist", { name: "Connection editor" })).toBeVisible();
}

test("separates classification, filtered results, and connection detail without losing management controls", async ({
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
      "Include connections/work/*.conf\n" +
      "Include groups.sshc.conf\n" +
      "# <<< sshc groups\n" + entry,
  );
  await installation.write("connections/home/nas.conf", nas);
  await installation.write(
    "connections/home/eu/api.conf",
    "Host eu-api\n\tHostName 198.51.100.21\n\tUser aida\n",
  );
  await installation.write("conf.d/10-home.conf", "");
  await openApplication(page, installation);
  await openSection(page, "Connections");
  const browser = page.getByRole("navigation", { name: "Connections" });
  const groups = page.getByRole("navigation", { name: "Groups" });
  const results = page.getByRole("region", { name: "Connection results" });

  await expect(results.getByText("ops@203.0.113.10:2222", { exact: true })).toBeVisible();
  await expect(results.getByText("aida@198.51.100.20", { exact: true })).toBeVisible();
  await expect(results.getByRole("region", { name: "home group, 1 connections" })).toBeVisible();
  await expect(results.getByRole("region", { name: "home/eu group, 1 connections" })).toBeVisible();
  await expect(results.getByRole("region", { name: "Ungrouped group, 1 connections" })).toBeVisible();
  // The heading, its count and New connection share one row above the lists.
  const headerHeight = await page.locator("header", { has: page.getByRole("heading", { name: "Connections", exact: true }) }).evaluate((element) =>
    element.getBoundingClientRect().height,
  );
  expect(headerHeight).toBeLessThanOrEqual(80);

  await groups.getByRole("button", { name: "home", exact: true }).click();
  await expect(results.getByRole("button", { name: "nas", exact: true })).toBeVisible();
  await expect(results.getByRole("button", { name: "eu-api", exact: true })).toBeVisible();
  await expect(results.getByRole("button", { name: "bastion", exact: true })).toHaveCount(0);
  await groups.getByRole("button", { name: "home/eu", exact: true }).click();
  await expect(results.getByRole("region", { name: "home/eu group, 1 connections" })).toBeVisible();
  await expect(results.getByRole("button", { name: "nas", exact: true })).toHaveCount(0);

  await groups.getByRole("button", { name: "All", exact: true }).click();
  await browser.getByRole("searchbox", { name: "Filter connections" }).fill("198.51.100.20");
  await expect(results.getByRole("button", { name: "nas", exact: true })).toBeVisible();
  await browser.getByRole("searchbox", { name: "Filter connections" }).fill("");
  await results.getByRole("button", { name: "bastion", exact: true }).click();
  await expect(page.getByRole("tablist", { name: "Connection editor" })).toBeVisible();
  await expect(browser).toBeVisible();

  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-connections-management-desktop.png`,
      fullPage: true,
    });
  }

  // 経由する接続先は、保存した接続先から選ぶ。一覧に無い行き先は、［その他］で書く。編集している接続先自身は並べない。
  const jump = page.getByRole("tabpanel", { name: "Basic" }).getByLabel("Connect through");
  await expect(jump.getByRole("option", { name: "Other (type it)" })).toBeAttached();
  await expect(jump.getByRole("option", { name: "bastion", exact: true })).toHaveCount(0);
  expect(await jump.getByRole("option").count()).toBeGreaterThan(2);

  const advancedTab = page.getByRole("tab", { name: "Advanced" });
  await advancedTab.click();
  await expect(advancedTab).toHaveAttribute("aria-selected", "true");
  await expect(advancedTab).toHaveCSS("border-bottom-width", "2px");
  await expect(page.getByRole("region", { name: "Port forwarding" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Other settings" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Discard changes" })).toHaveCount(0);
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-connections-editor-desktop-advanced.png`,
      fullPage: true,
    });
  }
});

test("adds Local, reverse and SOCKS forwarding from the advanced tab", async ({ page, installation }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openBastion(page, installation.url);
  await page.getByRole("tab", { name: "Advanced" }).click();
  await expect(page.getByText(/Listeners use 127\.0\.0\.1 on this device or the SSH server/)).toBeVisible();

  const forwardType = page.getByRole("combobox", { name: "Type", exact: true });
  await forwardType.selectOption("dynamic");
  await expect(page.getByLabel("Destination")).toHaveCount(0);
  await expect(page.getByText("Address chosen by the application")).toBeVisible();
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/port-forwarding-dynamic-desktop.png`, fullPage: true });
  }
  await forwardType.selectOption("local");
  await expect(page.getByLabel("Destination")).toHaveAttribute("placeholder", "127.0.0.1:5432");
  await page.getByLabel("Local port").fill("18080");
  await page.getByLabel("Destination").fill("127.0.0.1:5432");
  const forwarding = page.getByRole("region", { name: "Port forwarding" });
  await forwarding.getByRole("button", { name: "Add", exact: true }).click();
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/config/save" })).toBe(200);
  await expect(forwarding.getByRole("row", { name: /Local tunnel 18080 127\.0\.0\.1:5432/ })).toBeVisible();
  expect(await installation.read("config")).toContain("LocalForward 18080 127.0.0.1:5432");

  await forwardType.selectOption("remote");
  await page.getByLabel("SSH server port").fill("19080");
  await page.getByLabel("Destination").fill("127.0.0.1:3000");
  await forwarding.getByRole("button", { name: "Add", exact: true }).click();
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/config/save" })).toBe(200);
  await expect(forwarding.getByRole("row", { name: /Remote tunnel 19080 127\.0\.0\.1:3000/ })).toBeVisible();
  expect(await installation.read("config")).toContain("RemoteForward 19080 127.0.0.1:3000");

  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    // 保存したときの短い知らせが消えてから、見出しから保存のプレビューまでが1枚に入る高さで撮る。
    await expect(page.getByText("Saved your changes.")).toBeHidden({ timeout: 10_000 });
    await page.setViewportSize({ width: 1600, height: 1060 });
    await page.getByRole("heading", { name: "bastion", exact: true }).scrollIntoViewIfNeeded();
    await waitForStillScreen(page);
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/port-forwarding-settings-desktop.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await waitForStillScreen(page);
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/port-forwarding-settings-mobile.png`, fullPage: true });
  }
});

test("keeps the selected connection open when its tree item is clicked again", async ({
  page,
  installation,
}) => {
  await openBastion(page, installation.url);
  const connectionURL = page.url();

  await page
    .getByRole("navigation", { name: "Connections" })
    .getByRole("button", { name: "bastion", exact: true })
    .click();

  await expect(page.getByRole("tablist", { name: "Connection editor" })).toBeVisible();
  await expect(page.getByLabel("Port", { exact: true })).toHaveValue("2222");
  expect(page.url()).toBe(connectionURL);
});

test("shows Basic save actions only after a change and keeps them at the bottom of the screen", async ({
  page,
  installation,
}) => {
  await openBastion(page, installation.url);
  const save = page.getByRole("button", { name: "Save", exact: true });

  await expect(save).toHaveCount(0);
  await page.getByLabel("Port", { exact: true }).fill("2223");
  // The save actions stay at the bottom of the screen, whatever the form's length and however far it is scrolled.
  await expect(save).toBeInViewport();
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-connections-basic-save-area.png`,
    });
  }
});

test("a new connection on a PC opens with the focus in its name", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/connections", page.url()).href);
  await page.getByRole("button", { name: "Add connection" }).click();
  await expect(page.getByRole("form", { name: "New connection" }).getByLabel("Connection name")).toBeFocused();
});

test("creates a key-authenticated connection in an empty nested declared group", async ({
  page,
  installation,
}) => {
  const terminalLaunches: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/v1/terminal/sessions" && request.method() === "POST") {
      terminalLaunches.push(request.url());
    }
  });

  await openApplication(page, installation);
  await createGroups(page, ["home-lab", "home-lab/others"]);

  await openSection(page, "Keys");
  await openKeyCreation(page);
  await page.getByLabel("File name").fill("id_connection_e2e");
  await page.getByLabel(/Create without a passphrase/).check();
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  await openSection(page, "Connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  const form = page.getByRole("form", { name: "New connection" });
  await expect(form.getByRole("option", { name: "home-lab/others" })).toHaveCount(1);
  await form.getByLabel("Connection name").fill("lab-node");
  await form.getByRole("combobox", { name: "Group", exact: true }).selectOption("home-lab/others");
  await form.getByLabel("Host name or IP address").fill("2001:db8::1");
  await form.getByRole("textbox", { name: "User", exact: true }).fill("root");
  await form.getByLabel("Authentication method").selectOption({ label: "SSH private key" });
  const keyChoice = form.getByRole("combobox", { name: "SSH private key" });
  const keyId = await keyChoice.locator("option", { hasText: "id_connection_e2e" }).getAttribute("value");
  expect(keyId).not.toBeNull();
  await keyChoice.selectOption(keyId);

  expect(await clickAndAwait(page, "Create connection", { path: "/api/v1/connections" })).toBe(201);

  await expect(form).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "lab-node", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Basic" })).toHaveAttribute("aria-selected", "true");
  expect(terminalLaunches).toEqual([]);
  expect(await installation.read("connections/home-lab/others/lab-node.conf")).toBe(
    "Host lab-node\n" +
    "\tHostName 2001:db8::1\n" +
    "\tUser root\n" +
    "\tPort 22\n" +
    "\tIdentityFile ~/.ssh/id_connection_e2e\n",
  );
});

test("asks before leaving the page with a new connection half filled in", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  const form = page.getByRole("form", { name: "New connection" });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await form.getByLabel("Connection name").fill("half-done");

  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Home", exact: true }).click();
  const discard = page.getByRole("dialog", { name: "Discard changes" });
  await expect(discard).toContainText("Discard the new connection you are filling in?");
  await discard.getByRole("button", { name: "Keep editing" }).click();
  await expect(form.getByLabel("Connection name")).toHaveValue("half-done");

  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Home", exact: true }).click();
  await page.getByRole("dialog", { name: "Discard changes" }).getByRole("button", { name: "Discard changes" }).click();
  await expect(page).toHaveURL(new URL("/", installation.url).toString());
});

test("unlocks the password vault from the new connection and then creates it", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Connections");
  // The vault is open after signing in; report it locked once so the form asks for the master password.
  let reportedLocked = false;
  await page.route("**/api/v1/passwords", async (route) => {
    if (route.request().method() !== "GET" || reportedLocked) return route.fallback();
    reportedLocked = true;
    await route.fulfill({ json: { exists: true, unlocked: false, aliases: [], dedicatedKeyPassphrases: [], minPassphraseLength: 12 } });
  });
  await page.getByRole("button", { name: "Add connection" }).click();
  const form = page.getByRole("form", { name: "New connection" });
  await form.getByLabel("Authentication method").selectOption({ label: "Encrypted password for this connection" });
  await form.getByLabel("Master password", { exact: true }).fill(masterPassword);
  await form.getByRole("button", { name: "Unlock vault" }).click();

  await form.getByLabel("Connection name").fill("vault-node");
  await form.getByLabel("Host name or IP address").fill("vault.example");
  await form.getByRole("textbox", { name: "Connection password", exact: true }).fill("vault node password");
  expect(await clickAndAwait(page, "Create connection", { path: "/api/v1/connections" })).toBe(201);
  await expect(page.getByRole("heading", { name: "vault-node", exact: true })).toBeVisible();
});

test("creates a connection with a dedicated encrypted password and never starts it", async ({
  page,
  installation,
}) => {
  const password = "connection-only e2e password";
  const terminalLaunches: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/v1/terminal/sessions" && request.method() === "POST") {
      terminalLaunches.push(request.url());
    }
  });

  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page.getByRole("button", { name: "Add connection" }).click();
  const form = page.getByRole("form", { name: "New connection" });
  await form.getByLabel("Connection name").fill("password-node");
  await form.getByLabel("Host name or IP address").fill("password.example");
  await form.getByRole("textbox", { name: "Connection password", exact: true }).fill(password);

  expect(await clickAndAwait(page, "Create connection", { path: "/api/v1/connections" })).toBe(201);

  await expect(form).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "password-node", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Basic" })).toHaveAttribute("aria-selected", "true");
  expect(terminalLaunches).toEqual([]);
  const config = await installation.read("config");
  expect(config).toContain(
    "Host password-node\n\tHostName password.example\n\tPort 22\n",
  );
  expect(config).not.toContain(password);
  const sealed = await installation.read("sshc/secrets");
  expect(sealed).not.toContain(password);
  expect(sealed).not.toContain("password-node");
});

test("edits a host through the form and writes only the line that changed", async ({
  page,
  installation,
}) => {
  const before = await installation.read("config");
  await openBastion(page, installation.url);

  await page.getByLabel("Port", { exact: true }).fill("2244");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);

  const after = await installation.read("config");
  expect(after).toContain("Port 2244");
  expect(after).not.toContain("Port 2222");
  expect(after).toContain("# Managed by hand since 2019. Do not reformat.");
  expect(after).toContain("HostName=203.0.113.10");
  expect(after).toContain("User    ops");
  expect(after).toContain("Include conf.d/*.conf");
  expect(after.split("\n").length).toBe(before.split("\n").length);
});

test("keeps the committed summary stable while a Basic draft crosses editor areas", async ({
  page,
  installation,
}) => {
  await openBastion(page, installation.url);
  const summary = page.locator("[data-connection-summary]");

  await expect(page.getByRole("heading", { name: "bastion", exact: true })).toBeVisible();
  await expect(summary.getByText("ops@203.0.113.10:2222", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Port", { exact: true })).toHaveValue("2222");

  await page.getByLabel("Port", { exact: true }).fill("2244");
  await expect(summary.getByText("ops@203.0.113.10:2222", { exact: true })).toBeVisible();
  await expect(page.getByText("Unsaved changes", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Check reachability" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Check authentication with saved settings" })).toBeDisabled();

  await page.getByRole("tab", { name: "Resolved values" }).click();
  await page.getByRole("tab", { name: "Basic" }).click();
  await expect(page.getByLabel("Port", { exact: true })).toHaveValue("2244");

  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);
  await expect(summary.getByText("ops@203.0.113.10:2244", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Port", { exact: true })).toHaveValue("2244");
  await expect(page.getByRole("button", { name: "Check reachability" })).toBeEnabled();
});

test("keeps a Basic draft while changing group scope and asks before a connection switch", async ({
  page,
  installation,
}) => {
  await openBastion(page, installation.url);
  await page.getByLabel("Port", { exact: true }).fill("2244");
  const browser = page.getByRole("navigation", { name: "Connections" });
  const groups = page.getByRole("navigation", { name: "Groups" });

  await groups.getByRole("button", { name: "Ungrouped", exact: true }).click();
  expect(new URL(page.url()).pathname).toBe("/connections/servers");
  await expect(page.getByLabel("Port", { exact: true })).toHaveValue("2244");
  await groups.getByRole("button", { name: "All", exact: true }).click();
  expect(new URL(page.url()).pathname).toBe("/connections/servers");
  await expect(page.getByLabel("Port", { exact: true })).toHaveValue("2244");

  await browser.getByRole("button", { name: "nas", exact: true }).click();
  const firstDiscard = page.getByRole("dialog", { name: "Discard changes" });
  await expect(firstDiscard).toBeVisible();
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/connection-discard-modal.png`, fullPage: true });
  }
  await firstDiscard.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByRole("heading", { name: "bastion", exact: true })).toBeVisible();
  await expect(page.getByLabel("Port", { exact: true })).toHaveValue("2244");

  await browser.getByRole("button", { name: "nas", exact: true }).click();
  const secondDiscard = page.getByRole("dialog", { name: "Discard changes" });
  await secondDiscard.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.getByRole("heading", { name: "nas", exact: true })).toBeVisible();
});

test("saves and replaces a key-owned passphrase without changing another key's shared value", async ({
  page,
  installation,
}) => {
  const firstPassphrase = "first connection key phrase";
  const nextPassphrase = "next connection key phrase";
  await openApplication(page, installation);
  await openSection(page, "Keys");

  for (const fileName of ["id_connection_owned", "id_connection_sibling"]) {
    await openKeyCreation(page);
    await page.getByLabel("File name").fill(fileName);
    await page.getByRole("textbox", { name: "Passphrase" }).fill(firstPassphrase);
    expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);
  }

  const sibling = page.getByRole("row", { name: /id_connection_sibling\b/ }).first();
  await sibling.getByRole("button", { name: "Actions for id_connection_sibling" }).click();
  await page.getByRole("menuitem", { name: "Save passphrase" }).click();
  await page.getByLabel("Passphrase name").fill("shared-sibling-phrase");
  await page.getByLabel("Passphrase value", { exact: true }).fill(firstPassphrase);
  expect(await clickAndAwait(
    page,
    "Save and use for this key",
    { path: "/api/v1/credentials/key_passphrase/assign", method: "PUT" },
  )).toBe(200);

  const owned = page.getByRole("row", { name: /id_connection_owned\b/ }).first();
  await owned.getByRole("button", { name: "Actions for id_connection_owned" }).click();
  await page.getByRole("menuitem", { name: "Save passphrase" }).click();
  await page.getByLabel("Use a stored passphrase").selectOption("shared-sibling-phrase");
  expect(await clickAndAwait(
    page,
    "Use this passphrase",
    { path: "/api/v1/credentials/key_passphrase/assign", method: "PUT" },
  )).toBe(200);

  await openSection(page, "Connections");
  await page
    .getByRole("navigation", { name: "Connections" })
    .getByRole("button", { name: "bastion", exact: true })
    .click();
  const keyChoice = page.getByLabel("SSH private key");
  const ownedId = await keyChoice.locator("option", { hasText: "id_connection_owned" }).getAttribute("value");
  expect(ownedId).not.toBeNull();
  await keyChoice.selectOption(ownedId);
  // Whether a passphrase is saved shows under the key; the editor opens only on request.
  await expect(page.getByText(/uses the shared saved passphrase “shared-sibling-phrase”/)).toBeVisible();
  await expect(page.getByLabel("New saved key passphrase", { exact: true })).not.toBeVisible();
  await page.getByText("Save or change key passphrase").click();
  await expect(page.getByText(/uses the shared saved passphrase “shared-sibling-phrase”/)).toBeVisible();
  await page.getByLabel("New saved key passphrase", { exact: true }).fill(firstPassphrase);
  await page.getByLabel("Confirm saved key passphrase", { exact: true }).fill(firstPassphrase);
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);
  await expect(page.getByText("A passphrase is saved only for this key.")).toBeVisible();
  await expect(page.getByLabel("New saved key passphrase", { exact: true })).not.toBeVisible();

  await openSection(page, "Key passphrases");
  const shared = page
    .getByRole("region", { name: "Key passphrases" })
    .getByRole("article", { name: "shared-sibling-phrase" });
  await expect(shared).toContainText("id_connection_sibling");
  await expect(shared).not.toContainText("id_connection_owned");

  await openSection(page, "Keys");
  const ownedAfterSave = page.getByRole("row", { name: /id_connection_owned\b/ }).first();
  await ownedAfterSave.getByRole("button", { name: "Actions for id_connection_owned" }).click();
  await page.getByRole("menuitem", { name: "Change passphrase" }).click();
  await page.getByLabel("Current passphrase", { exact: true }).fill(firstPassphrase);
  await page.getByLabel("New passphrase", { exact: true }).fill(nextPassphrase);
  const [passphraseChanged] = await Promise.all([
    page.waitForResponse((response) => response.url().includes("/passphrase") && response.request().method() === "POST"),
    page.locator("form").filter({ has: page.getByLabel("Current passphrase", { exact: true }) })
      .getByRole("button", { name: "Change passphrase", exact: true }).click(),
  ]);
  expect(passphraseChanged.status()).toBe(200);

  await openSection(page, "Connections");
  await page
    .getByRole("navigation", { name: "Connections" })
    .getByRole("button", { name: "bastion", exact: true })
    .click();
  await expect(page.getByText("A passphrase is saved only for this key.")).toBeVisible();
  await expect(page.getByLabel("New saved key passphrase", { exact: true })).not.toBeVisible();
  await page.getByText("Save or change key passphrase").click();
  await expect(page.getByText("A passphrase is saved only for this key.")).toBeVisible();
  await page.getByLabel("New saved key passphrase", { exact: true }).fill(nextPassphrase);
  await page.getByLabel("Confirm saved key passphrase", { exact: true }).fill(nextPassphrase);
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);
  await expect(page.getByText("A passphrase is saved only for this key.")).toBeVisible();
  await expect(page.getByLabel("New saved key passphrase", { exact: true })).not.toBeVisible();
  await expect(page.locator("body")).not.toContainText(firstPassphrase);
  await expect(page.locator("body")).not.toContainText(nextPassphrase);

  const sealed = await installation.read("sshc/secrets");
  expect(sealed).not.toContain(firstPassphrase);
  expect(sealed).not.toContain(nextPassphrase);
});

test("opens a connection inside the application", async ({
  page,
  installation,
}) => {
  const opened: unknown[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname === "/api/v1/terminal/sessions" && request.method() === "POST") {
      opened.push(request.postDataJSON());
    }
  });
  await openApplication(page, installation);

  await openSection(page, "Connections");
  await page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: "bastion", exact: true }).click();
  const connect = page.getByRole("button", { name: "Connect", exact: true });
  await expect(connect).toBeEnabled();
  await connect.click();

  await expect.poll(() => opened).toEqual([{ kind: "ssh", alias: "bastion" }]);
});

test("edits the same host through Raw and keeps every other byte", async ({
  page,
  installation,
}) => {
  await openBastion(page, installation.url);
  await chooseConnectionAction(page, "Edit as text");

  const editor = codeField(page, /Block text/);
  await replaceCodeFieldLine(editor, "Port 2222", "Port 2255\n\tCompression yes");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/config/save" })).toBe(200);

  const after = await installation.read("config");
  expect(after).toContain("Port 2255");
  expect(after).toContain("Compression yes");
  expect(after).toContain("# Managed by hand since 2019. Do not reformat.");
  expect(after).toContain("ServerAliveInterval 30");
});

test("shows a save preview diff of exactly what was written", async ({ page, installation }) => {
  await openBastion(page, installation.url);
  await page.getByLabel("Port", { exact: true }).fill("2299");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);

  const preview = page.getByRole("region", { name: "Save preview" });
  await expect(preview).toContainText("2299");
  await expect(preview).not.toContainText("Changed on disk since you loaded it");
  expect(await installation.read("config")).toContain("Port 2299");
});

test("refuses a save whose base is stale and shows the three-way conflict", async ({
  page,
  installation,
}) => {
  await openBastion(page, installation.url);

  const external = (await installation.read("config")).replace(
    "Host *",
    "Host edited-outside\n\tHostName 192.0.2.99\n\nHost *",
  );
  await installation.write("config", external);

  await page.getByLabel("Port", { exact: true }).fill("2277");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(409);

  await expect(page.getByText("Changed on disk since you loaded it")).toBeVisible();
  await expect(page.getByText("Your pending change")).toBeVisible();

  const after = await installation.read("config");
  expect(after).toBe(external);
  expect(after).not.toContain("Port 2277");
});

test("shows connection checks on Basic and starts nothing unasked", async ({
  page,
  installation,
}) => {
  const started: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" &&
      (path.startsWith("/api/v1/diagnostics/") || path === "/api/v1/terminal/launch")) {
      started.push(path);
    }
  });

  await openBastion(page, installation.url);

  await expect(page.getByRole("tab", { name: "Basic" })).toHaveAttribute("aria-selected", "true");
  const panel = page.getByRole("region", { name: "Connection checks" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("button", { name: "Check reachability" })).toBeEnabled();
  await expect(panel.getByRole("button", { name: "Check authentication with saved settings" })).toBeEnabled();
  expect(started).toEqual([]);
});

test("shows where each value comes from without a confirmation", async ({ page, installation }) => {
  await openBastion(page, installation.url);
  await page.getByRole("tab", { name: "Resolved values" }).click();

  await expect(page.getByRole("region", { name: "Settings analysis" })).toBeVisible();
  const show = page.getByRole("button", { name: "Show the sources" });
  await expect(show).toBeEnabled();
  await show.click();

  await expect(page.getByRole("table", { name: "Configuration lines related to this connection" })).toBeVisible();
});

test("edits the display order it stores", async ({
  page,
  installation,
}) => {
  await openBastion(page, installation.url);
  await page.getByRole("tab", { name: "Display & terminal" }).click();

  await page.getByLabel(/Display order/).fill("-1");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/config/save" })).toBe(200);
  expect(JSON.parse(await installation.read("sshc/metadata.json")).hosts[0].order).toBe(-1);
});

test("keeps sshc changes as a draft until they are saved or discarded", async ({
  page,
  installation,
}) => {
  await openBastion(page, installation.url);
  await page.getByRole("tab", { name: "Display & terminal" }).click();
  const saveRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/v1/config/save")) saveRequests.push(request.url());
  });
  const save = page.getByRole("button", { name: "Save", exact: true });
  const encoding = page.getByLabel("Remote text encoding");

  await expect(save).toHaveCount(0);
  await encoding.selectOption("shift_jis");
  await expect(save).toBeVisible();
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect", exact: true })).toBeDisabled();
  await page.getByRole("tab", { name: "Basic" }).click();
  await expect(page.getByLabel("Port", { exact: true })).toBeDisabled();
  await page.getByRole("tab", { name: "Display & terminal" }).click();
  await expect(encoding).toHaveValue("shift_jis");

  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(save).toHaveCount(0);
  await expect(encoding).toHaveValue("");
  await expect(page.getByText("Unsaved changes")).toHaveCount(0);
  expect(saveRequests).toEqual([]);
});

test("keeps the saved SSH encoding selected after metadata refresh", async ({
  page,
  installation,
}) => {
  await openBastion(page, installation.url);
  await page.getByRole("tab", { name: "Display & terminal" }).click();

  const encoding = page.getByLabel("Remote text encoding");
  await encoding.selectOption("shift_jis");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/config/save" })).toBe(200);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await expect(encoding).toHaveValue("shift_jis");
  expect(JSON.parse(await installation.read("sshc/metadata.json")).hosts[0].encoding).toBe("shift_jis");
});

test("moves to another connection right after the sshc settings are saved, without asking to discard", async ({
  page,
  installation,
}) => {
  await openBastion(page, installation.url);
  await page.getByRole("tab", { name: "Display & terminal" }).click();
  await page.getByLabel("Remote text encoding").selectOption("euc-jp");

  // 書き込みが済んだあと、ページが保存済みの接続を読み直し終える前に、別の接続を選ぶ。
  let finishReload: () => void = () => undefined;
  const reloadHeld = new Promise<void>((resolve) => {
    finishReload = resolve;
  });
  await page.route("**/api/v1/config/overview", async (route) => {
    await reloadHeld;
    await route.continue();
  });
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/config/save" })).toBe(200);
  await page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: "nas", exact: true }).click();
  finishReload();

  await expect(page.getByRole("heading", { name: "nas" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Discard changes" })).toHaveCount(0);
  expect(JSON.parse(await installation.read("sshc/metadata.json")).hosts[0].encoding).toBe("euc-jp");
});

test("brings the reload button into view when the reload after a save at the bottom of the tab fails", async ({
  page,
  installation,
}) => {
  await openBastion(page, installation.url);
  await page.getByRole("tab", { name: "Display & terminal" }).click();
  await page.getByLabel("Remote text encoding").selectOption("shift_jis");
  await page.getByRole("heading", { name: "bastion" }).evaluate((heading) => {
    let scroller = heading.parentElement;
    while (scroller !== null && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    scroller?.scrollTo({ top: scroller.scrollHeight });
  });
  await expect(page.getByRole("heading", { name: "bastion" })).not.toBeInViewport();

  await page.route("**/api/v1/config/overview", (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ code: "unavailable", message: "unavailable" }) }));
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/config/save" })).toBe(200);

  const reload = page.getByRole("button", { name: "Reload saved connection" });
  await expect(reload).toBeFocused();
  await expect(reload).toBeInViewport();
  await expect(page.getByText("The settings were saved, but the updated connection could not be loaded.")).toBeInViewport();
  await expect(page.getByText(/Reloading the saved connection/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Connect", exact: true })).toBeDisabled();
});

test("re-associates settings whose connection is gone, without guessing", async ({
  page,
  installation,
}) => {
  await installation.write(
    "sshc/metadata.json",
    JSON.stringify({
      schemaVersion: metadataSchemaVersion,
      groups: [{ name: "work" }],
      hosts: [
        { identity: { path: "config", alias: "retired" }, tags: ["ci"], colour: "#f97316" },
      ],
    }),
  );
  await openApplication(page, installation);
  await openSection(page, "Connections");

  const panel = page.getByRole("region", { name: "Settings without a connection" });
  await expect(panel).toBeVisible();
  await expect(panel.getByText("retired in config")).toBeVisible();
  await expect(panel.getByText(/tags ci/)).toBeVisible();

  await panel.getByLabel("Re-associate retired with").selectOption("config\u0000bastion");
  expect(await clickAndAwait(page, "Re-associate retired", { path: "/api/v1/config/save" })).toBe(200);

  const saved = JSON.parse(await installation.read("sshc/metadata.json"));
  expect(saved.hosts).toHaveLength(1);
  expect(saved.hosts[0]).toMatchObject({
    identity: { path: "config", alias: "bastion" },
    tags: ["ci"],
    colour: "#f97316",
  });
  expect(saved.hosts[0].orphan).toBeUndefined();
});

test("writes a comment into the configuration file above the Host line", async ({
  page,
  installation,
}) => {
  const before = await installation.read("config");
  await openBastion(page, installation.url);

  await chooseConnectionAction(page, "Comment");
  await page.getByLabel("Comment", { exact: true }).fill("the production bastion\nask infra before changing it");
  expect(await clickAndAwait(page, "Save comment", { path: "/api/v1/config/save" })).toBe(200);

  const after = await installation.read("config");
  expect(after).toContain("# the production bastion\n# ask infra before changing it\nHost bastion\n");

  expect(after).toContain("# Managed by hand since 2019. Do not reformat.\n\nIgnoreUnknown UnknownFutureDirective\nInclude conf.d/*.conf");
  expect(after.replace("# the production bastion\n# ask infra before changing it\n", "")).toBe(before);
});

test("removes the comment lines when the comment is cleared", async ({ page, installation }) => {
  const before = await installation.read("config");
  await openBastion(page, installation.url);

  await chooseConnectionAction(page, "Comment");
  await page.getByLabel("Comment", { exact: true }).fill("temporary");
  expect(await clickAndAwait(page, "Save comment", { path: "/api/v1/config/save" })).toBe(200);
  await expect(page.getByLabel("Comment", { exact: true })).toHaveCount(0);

  await chooseConnectionAction(page, "Comment");
  await expect(page.getByLabel("Comment", { exact: true })).toHaveValue("temporary");
  await expect(page.getByRole("button", { name: "Save comment" })).toBeDisabled();
  await page.getByLabel("Comment", { exact: true }).fill("");
  expect(await clickAndAwait(page, "Save comment", { path: "/api/v1/config/save" })).toBe(200);

  expect(await installation.read("config")).toBe(before);
});

test("takes a comment with the connection it describes when the block moves", async ({
  page,
  installation,
}) => {
  await installation.write(
    "conf.d/10-home.conf",
    "# the file server\nHost nas\n\tHostName 198.51.100.20\n\n# the printer\nHost printer\n\tHostName 198.51.100.30\n",
  );
  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: "nas", exact: true }).click();
  await chooseConnectionAction(page, "Comment");
  await expect(page.getByLabel("Comment", { exact: true })).toHaveValue("the file server");
  await page.getByRole("button", { name: "Cancel" }).click();

  await chooseConnectionAction(page, "Change storage file");
  await page.getByLabel("Storage file").selectOption("config");
  expect(await clickAndAwait(page, "Change storage file", { path: "/api/v1/config/save" })).toBe(200);

  expect(await installation.read("config")).toContain("# the file server\nHost nas\n");
  const source = await installation.read("conf.d/10-home.conf");
  expect(source).not.toContain("the file server");
  expect(source).toContain("# the printer\nHost printer\n");
});

test("takes a comment with the connection when the block is deleted", async ({
  page,
  installation,
}) => {
  await installation.write(
    "conf.d/10-home.conf",
    "# the file server\nHost nas\n\tHostName 198.51.100.20\n\n# the printer\nHost printer\n\tHostName 198.51.100.30\n",
  );
  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: "nas", exact: true }).click();

  await chooseConnectionAction(page, "Delete…");
  expect(await clickAndAwait(page, "Delete it", { path: "/api/v1/config/save" })).toBe(200);

  const after = await installation.read("conf.d/10-home.conf");
  expect(after).not.toContain("the file server");
  expect(after).toContain("# the printer\nHost printer\n");
});

test("shows an empty group in the management tree and moves an ungrouped connection into it", async ({
  page,
  installation,
}) => {
  await openApplication(page, installation);
  await createGroups(page, ["work"]);

  const browser = page.getByRole("navigation", { name: "Connections" });
  const groups = page.getByRole("navigation", { name: "Groups" });
  await expect(groups.getByRole("button", { name: "work", exact: true })).toBeVisible();

  await browser.getByRole("button", { name: "bastion", exact: true }).click();
  await chooseConnectionAction(page, "Move to group…");
  await page.getByLabel("Primary group").selectOption("work");
  expect(await clickAndAwait(page, "Move to this group", { path: "/api/v1/config/save" })).toBe(200);

  await expect(async () => {
    expect(await installation.read("connections/work/config.conf")).toContain("Host bastion");
  }).toPass();
  expect(await installation.read("config")).not.toContain("Host bastion\n");

  await expect(groups.getByRole("button", { name: "work", exact: true })).toBeVisible();
  await expect(browser.getByRole("button", { name: "bastion", exact: true })).toHaveAttribute("aria-current", "true");
});

test("keeps sshc-only settings in the connection editor", async ({
  page,
  installation,
}) => {
  await openBastion(page, installation.url);
  await expect(page.getByRole("tablist", { name: "Connection editor" })).toHaveCSS("position", "static");
  await page.getByRole("tab", { name: "Display & terminal" }).click();

  await expect(page.getByRole("tabpanel", { name: "Display & terminal" })).toBeVisible();
  await expect(page.getByLabel("Remote text encoding")).toBeVisible();
  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await waitForStillScreen(page);
    await page.screenshot({
      path: `${process.env.SSHC_VISUAL_DIR}/sshc-connections-editor-desktop-sshc.png`,
      fullPage: true,
    });
  }
});

test("a connection keeps its own terminal background colour, and can return to the preset's", async ({ page, installation }) => {
  await openBastion(page, installation.url);
  await page.getByRole("tab", { name: "Display & terminal" }).click();
  const choice = page.getByRole("group", { name: "Terminal background colour" });

  await choice.getByRole("button", { name: "Custom" }).click();
  await page.getByLabel("Terminal background colour", { exact: true }).and(page.locator("input")).fill("#102030");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeHidden();

  await page.reload();
  await page.getByRole("tab", { name: "Display & terminal" }).click();
  await expect(page.getByLabel("Terminal background colour", { exact: true }).and(page.locator("input"))).toHaveValue("#102030");
  await choice.getByRole("button", { name: "Use the preset's" }).click();
  await expect(page.getByLabel("Terminal background colour", { exact: true }).and(page.locator("input"))).toHaveCount(0);
});

test("chooses the VPN beside the destination, and shows the route in front of the address afterwards", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", JSON.stringify({
    schemaVersion: metadataSchemaVersion,
    vpnProfiles: [{ id: "a".repeat(32), name: "office-vpn", backend: "wireguard", wireguard: { servers: ["vpn.example.jp"] } }],
  }));
  const before = await installation.read("conf.d/10-home.conf");
  await openApplication(page, installation);
  await openSection(page, "Connections");
  const list = page.getByRole("navigation", { name: "Connections" });
  await list.getByRole("button", { name: "nas", exact: true }).click();
  const summary = page.locator("[data-connection-summary]");
  await expect(summary).not.toContainText("office-vpn");

  await page.getByRole("tabpanel", { name: "Basic" }).getByLabel("VPN", { exact: true }).selectOption("office-vpn");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);

  await expect(summary).toContainText("office-vpn");
  await expect(list.getByRole("button", { name: "nas", exact: true })).toContainText("office-vpn");
  const metadata = JSON.parse(await installation.read("sshc/metadata.json")) as { hosts: { identity: { alias: string }; vpn?: string }[] };
  expect(metadata.hosts.find((host) => host.identity.alias === "nas")?.vpn).toBe("office-vpn");
  // VPN は sshc だけの設定なので、接続先のファイルには書かない。
  expect(await installation.read("conf.d/10-home.conf")).toBe(before);

  await openSection(page, "Home");
  await expect(page.getByRole("button", { name: /nas/ }).first()).toContainText("office-vpn");
});

// 半端な位置に置いたアイコンは、1倍の画面で下へ丸めて描かれ、字は動かないので、字とずれて見える。
test("the icon of a button with a label sits on whole pixels, at the middle of the button", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Connections");
  const button = page.getByRole("button", { name: "Add connection", exact: true }).first();
  const place = await button.evaluate((element) => {
    const outer = element.getBoundingClientRect();
    const icon = element.querySelector("svg")!.getBoundingClientRect();
    return { above: icon.top - outer.top, below: outer.bottom - icon.bottom };
  });
  expect(place.above).toBe(place.below);
  expect(Number.isInteger(place.above)).toBe(true);
});

test("the values in effect show the whole value and the file and line it comes from, beside the list and with room to spare", async ({ page, installation }) => {
  const path = "connections/fleet-fukuoka-production/pelican-hosts.conf";
  const hostName = "ip-192-0-2-187.ap-northeast-1.compute.internal.fleet-fukuoka.example.com";
  await installation.write(path, `Host pelican\n  HostName ${hostName}\n`);
  await installation.write("config", "Include connections/*/*.conf\n");
  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: "pelican", exact: true }).click();
  await page.getByRole("tab", { name: "Resolved values" }).click();
  const row = page.getByRole("row", { name: /HostName/ });
  for (const width of [1024, 1280, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    for (const text of [hostName, `${path}:2`]) {
      const shown = row.getByText(text, { exact: true });
      await expect(shown).toBeVisible();
      expect(await shown.evaluate((element) => element.scrollWidth <= element.clientWidth), `${width}: ${text}`).toBe(true);
    }
  }
});

test("the list with the whole width shows when each connection was last opened, at every width it has columns", async ({ page, installation }) => {
  const alias = "pelican-fukuoka-production-database-primary-0001";
  await installation.write("config", `Host ${alias}\n  HostName ip-192-0-2-187.ap-northeast-1.compute.example.com\n  User deploy\n`);
  // 年の違う日時が、いちばん長い書き方になる。
  await installation.write("sshc/recent-connections.json", JSON.stringify({
    schemaVersion: 1, entries: [{ alias, lastConnectedAt: "2024-11-22T11:52:00Z" }],
  }));
  await openApplication(page, installation);
  await openSection(page, "Connections");
  const row = page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: alias, exact: true });
  const at = row.getByText(/11\/22\/2024/);
  for (const width of [1024, 1100, 1280, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(at).toBeVisible();
    expect(await at.evaluate((element) => element.scrollWidth <= element.clientWidth), String(width)).toBe(true);
  }
  await expect(at).toHaveAttribute("title", /^Last connected /);
});
