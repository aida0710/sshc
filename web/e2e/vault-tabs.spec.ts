import { expect, masterPassword, openApplication, openSection, sessionStatus, test } from "./support/environment";

test("unlocking the vault in one tab opens the other tabs of the same browser", async ({ page, context, installation }) => {
  await openApplication(page, installation);
  const other = await context.newPage();
  await other.goto(new URL("/", installation.url).href);
  await expect(sessionStatus(other)).toContainText("Local session active");

  await openSection(page, "Account passwords");
  await page.getByRole("button", { name: "Lock sshc", exact: true }).click();
  await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
  await expect(other.getByLabel("Master password", { exact: true })).toBeVisible();

  await page.getByLabel("Master password", { exact: true }).fill(masterPassword);
  await page.getByRole("button", { name: "Open", exact: true }).click();

  await expect(sessionStatus(page)).toContainText("Local session active");
  await expect(sessionStatus(other)).toContainText("Local session active");
});
