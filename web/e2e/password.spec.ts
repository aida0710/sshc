import { clickAndAwait, expect, openApplication, openSection, test } from "./support/environment";
import { openKeyCreation } from "./support/keys";

test("stores a password for a host and never shows it again", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: "bastion", exact: true }).click();

  const panel = page.getByRole("region", { name: "Authentication" });
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel("SSH private key")).toHaveValue("");

  await panel.getByLabel("Password", { exact: true }).selectOption("dedicated_password");
  await panel.getByRole("textbox", { name: "Connection password", exact: true }).fill("hunter2");
  const saved = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/v1/connections" && response.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).status()).toBe(200);

  await expect(panel.getByLabel("Password", { exact: true }).locator("option:checked")).toHaveText("Password for this connection");
  await expect(page.locator("body")).not.toContainText("hunter2");

  const sealed = await installation.read("sshc/secrets");
  expect(sealed).not.toContain("hunter2");
  expect(sealed).not.toContain("bastion");
});

test("selecting a key removes the stored password assignment and returning to agent auth permits a new one", async ({
  page,
  installation,
}) => {
  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: "bastion", exact: true }).click();

  let panel = page.getByRole("region", { name: "Authentication" });
  await panel.getByLabel("Password", { exact: true }).selectOption("dedicated_password");
  await panel.getByRole("textbox", { name: "Connection password", exact: true }).fill("first e2e password");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);

  await openSection(page, "Keys");
  await openKeyCreation(page);
  await page.getByLabel("File name").fill("id_exclusive_auth");
  await page.getByLabel(/Create without a passphrase/).check();
  expect(await clickAndAwait(page, "Create key", { path: "/api/v1/keys" })).toBe(201);

  await openSection(page, "Connections");
  await page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: "bastion", exact: true }).click();
  panel = page.getByRole("region", { name: "Authentication" });
  const keyChoice = panel.getByLabel("SSH private key");
  const keyId = await keyChoice.getByRole("option", { name: /id_exclusive_auth/ }).getAttribute("value");
  expect(keyId).not.toBeNull();

  await keyChoice.selectOption(keyId);
  await expect(panel.getByLabel("Password", { exact: true })).toHaveCount(0);
  await expect(panel.getByText(/will remove this connection's assignment/)).toBeVisible();
  const connectionURL = page.url();
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);
  await expect(page).toHaveURL(connectionURL);
  await expect(panel.getByText(/will remove this connection's assignment/)).toHaveCount(0);
  await expect(panel.getByLabel("Password", { exact: true })).toHaveCount(0);
  expect(await installation.read("config")).toContain("IdentityFile ~/.ssh/id_exclusive_auth");

  await keyChoice.selectOption("");
  await expect(panel.getByLabel("Password", { exact: true })).toBeVisible();
  await panel.getByLabel("Password", { exact: true }).selectOption("dedicated_password");
  await panel.getByRole("textbox", { name: "Connection password", exact: true }).fill("replacement e2e password");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);
  expect(await installation.read("config")).not.toContain("IdentityFile");
  await expect(page.locator("body")).not.toContainText("replacement e2e password");
});

test("locking the vault returns the application to its front door", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Account passwords");

  await page.getByRole("button", { name: "Lock sshc" }).click();

  await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);
});


test("stays on the screen that creates a vault when the language is changed there", async ({ page, installation }) => {
  await page.goto(installation.url);
  await expect(page.getByRole("button", { name: "Create the vault" })).toBeVisible();

  await page.getByLabel("Lang menu").selectOption("ja");

  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.getByRole("button", { name: "Vaultを作成" })).toBeVisible();
});

test("passwordless vaults hide manual locks and current password while protected vaults retain them", async ({ page, installation }) => {
  await page.goto(installation.url);
  await page.getByLabel("Use without a password").check();
  expect(await clickAndAwait(page, "Create the vault", { path: "/api/v1/passwords/initialise" })).toBe(200);
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  await openSection(page, "Account passwords");
  await expect(page.getByRole("heading", { name: "Account passwords", exact: true, level: 2 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Lock sshc" })).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await page.getByRole("searchbox", { name: "Search sessions, hosts, files, snippets and settings" }).fill("Lock the vault");
  await expect(page.getByRole("option", { name: /Lock the vault/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await openSection(page, "Vault");
  await expect(page.getByLabel("Current master password", { exact: true })).toHaveCount(0);
  await page.getByLabel("New master password", { exact: true }).fill("1234");
  await page.getByLabel("Confirm new master password", { exact: true }).fill("1234");
  expect(await clickAndAwait(page, "Change the master password", { path: "/api/v1/passwords/change" })).toBe(200);
  expect(await installation.read("sshc/local-vault-key")).toBe("");
  await openSection(page, "Account passwords");
  await expect(page.getByRole("button", { name: "Lock sshc" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.getByRole("searchbox", { name: "Search sessions, hosts, files, snippets and settings" }).fill("Lock the vault");
  await page.getByRole("option", { name: /Lock the vault/ }).click();
  await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
  await page.getByLabel("Master password", { exact: true }).fill("1234");
  expect(await clickAndAwait(page, "Open", { path: "/api/v1/passwords/unlock" })).toBe(200);
  await openSection(page, "Vault");
  await page.getByLabel("Current master password", { exact: true }).fill("1234");
  await page.getByLabel("Use without a password").check();
  expect(await clickAndAwait(page, "Change the master password", { path: "/api/v1/passwords/change" })).toBe(200);
  expect(await installation.read("sshc/local-vault-key")).not.toBe("");
  await expect(page.getByLabel("Current master password", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await page.getByRole("searchbox", { name: "Search sessions, hosts, files, snippets and settings" }).fill("Lock the vault");
  await expect(page.getByRole("option", { name: /Lock the vault/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  await expect(page.getByLabel("Master password", { exact: true }).and(page.locator("input"))).toHaveCount(0);
  await openSection(page, "Account passwords");
  await expect(page.getByRole("heading", { name: "Account passwords", exact: true, level: 2 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Lock sshc" })).toHaveCount(0);
});
