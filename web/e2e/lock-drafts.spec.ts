import type { BrowserContext, Page } from "@playwright/test";
import { appendCodeFieldText, codeField, codeFieldLines } from "./support/codeField";
import { saveButton } from "./support/saveBar";
import { expect, masterPassword, openApplication, openSection, sessionStatus, test, type Installation } from "./support/environment";

// lockAndUnlock は、ほかのタブからロックし、もとのタブで解除する。自動ロックと同じく、もとのタブでは何も操作しない。
async function lockAndUnlock(page: Page, context: BrowserContext, installation: Installation): Promise<void> {
  const other = await context.newPage();
  await other.goto(new URL("/", installation.url).href);
  await openSection(other, "Account passwords");
  await other.getByRole("button", { name: "Lock sshc", exact: true }).click();
  await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
  await other.close();
  await page.getByLabel("Master password", { exact: true }).fill(masterPassword);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(sessionStatus(page)).toContainText("Local session active");
}

test("a connection being created is still there after the vault was locked, without its password", async ({ page, context, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page.getByRole("button", { name: "Add connection" }).first().click();
  await page.getByLabel("Connection name", { exact: true }).fill("pelican");
  await page.getByLabel("Host name or IP address", { exact: true }).fill("pelican.example.test");
  await page.getByLabel("Connection password", { exact: true }).fill("not to be kept");

  await lockAndUnlock(page, context, installation);

  await expect(page.getByLabel("Connection name", { exact: true })).toHaveValue("pelican");
  await expect(page.getByLabel("Host name or IP address", { exact: true })).toHaveValue("pelican.example.test");
  await expect(page.getByLabel("Connection password", { exact: true })).toHaveValue("");
});

test("an edited connection keeps its unsaved changes across a lock and can be saved", async ({ page, context, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: "bastion", exact: true }).click();
  await page.getByLabel("Port", { exact: true }).fill("2255");

  await lockAndUnlock(page, context, installation);

  await expect(page.getByLabel("Port", { exact: true })).toHaveValue("2255");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => installation.read("config")).toContain("Port 2255");
});

test("the text of an SSH configuration file being edited is still there after the vault was locked", async ({ page, context, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Config");
  await appendCodeFieldText(codeField(page, "File text"), "# half written");

  await lockAndUnlock(page, context, installation);

  await expect(codeFieldLines(codeField(page, "File text"))).toContainText("# half written");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
});

test("a snippet being written is still open after the vault was locked", async ({ page, context, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/snippets", installation.url).href);
  await page.getByRole("button", { name: "Add snippet" }).first().click();
  await page.getByLabel("Name", { exact: true }).fill("rotate logs");

  await lockAndUnlock(page, context, installation);

  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("rotate logs");
});

test("settings changed but not saved are still there after the vault was locked", async ({ page, context, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/settings/sftp", installation.url).href);
  const speed = page.getByRole("spinbutton", { name: "Speed limit" });
  await speed.fill("128");
  await expect(saveButton(page)).toBeVisible();

  await lockAndUnlock(page, context, installation);

  await expect(speed).toHaveValue("128");
  await expect(saveButton(page)).toBeEnabled();
});
