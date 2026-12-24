import type { Page } from "@playwright/test";
import { appendCodeFieldText, codeField, codeFieldLines } from "./support/codeField";
import { saveButton } from "./support/saveBar";
import { expect, masterPassword, openApplication, openSection, sessionStatus, test, type Installation } from "./support/environment";

// lockAndUnlock は、ほかのタブからロックし、もとのタブで解除する。自動ロックと同じく、もとのタブでは何も操作しない。
// discarded は、消えた入力について、解除する前のロック画面に出ているはずの文である。
async function lockAndUnlock(page: Page, installation: Installation, discarded: string | null = null): Promise<void> {
  const other = await page.context().newPage();
  await other.goto(new URL("/", installation.url).href);
  await openSection(other, "Account passwords");
  await other.getByRole("button", { name: "Lock sshc", exact: true }).click();
  await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
  await other.close();
  const notice = page.getByText(/^Locking discarded/);
  if (discarded === null) await expect(notice).toHaveCount(0);
  else await expect(notice).toHaveText(discarded);
  await page.getByLabel("Master password", { exact: true }).fill(masterPassword);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(sessionStatus(page)).toContainText("Local session active");
}

test("a connection being created is still there after the vault was locked, without its password", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page.getByRole("button", { name: "Add connection" }).first().click();
  await page.getByLabel("Connection name", { exact: true }).fill("pelican");
  await page.getByLabel("Host name or IP address", { exact: true }).fill("pelican.example.test");
  await page.getByLabel("Connection password", { exact: true }).fill("not to be kept");

  await lockAndUnlock(page, installation, "Locking discarded the passwords and passphrases you were entering. The rest of what you entered comes back when you unlock.");

  await expect(page.getByLabel("Connection name", { exact: true })).toHaveValue("pelican");
  await expect(page.getByLabel("Host name or IP address", { exact: true })).toHaveValue("pelican.example.test");
  await expect(page.getByLabel("Connection password", { exact: true })).toHaveValue("");
});

test("an edited connection keeps its unsaved changes across a lock and can be saved", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: "bastion", exact: true }).click();
  await page.getByLabel("Port", { exact: true }).fill("2255");

  await lockAndUnlock(page, installation);

  await expect(page.getByLabel("Port", { exact: true })).toHaveValue("2255");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => installation.read("config")).toContain("Port 2255");
});

test("the text of an SSH configuration file being edited is still there after the vault was locked", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Config");
  await appendCodeFieldText(codeField(page, "File text"), "# half written");

  await lockAndUnlock(page, installation);

  await expect(codeFieldLines(codeField(page, "File text"))).toContainText("# half written");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
});

test("a snippet being written is still open after the vault was locked", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/snippets", installation.url).href);
  await page.getByRole("button", { name: "Add snippet" }).first().click();
  await page.getByLabel("Name", { exact: true }).fill("rotate logs");

  await lockAndUnlock(page, installation);

  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("rotate logs");
});

test("settings changed but not saved are still there after the vault was locked", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/settings/sftp", installation.url).href);
  const speed = page.getByRole("spinbutton", { name: "Speed limit" });
  await speed.fill("128");
  await expect(saveButton(page)).toBeVisible();

  await lockAndUnlock(page, installation);

  await expect(speed).toHaveValue("128");
  await expect(saveButton(page)).toBeEnabled();
});

test("the lock screen says that an unsaved VPN profile was discarded, since it can hold a private key", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "VPN");
  await page.getByLabel("Name", { exact: true }).fill("dunlin");

  await lockAndUnlock(page, installation, "Locking discarded your unsaved changes.");
});

test("the lock screen says that a password being added to the vault was discarded", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Account passwords");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByLabel("Password", { exact: true }).fill("not to be kept");

  await lockAndUnlock(page, installation, "Locking discarded your unsaved changes.");
});
