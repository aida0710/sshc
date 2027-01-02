import { clickAndAwait, expect, openSection, test, openApplication } from "./support/environment";
import { leaveInterruptedChange } from "./support/interruptedChange";

test("records a change in history and restores the previous bytes", async ({
  page,
  installation,
}) => {
  const original = await installation.read("config");

  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page
    .getByRole("navigation", { name: "Connections" })
    .getByRole("button", { name: "bastion", exact: true })
    .click();
  await page.getByLabel("Port", { exact: true }).fill("2233");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);
  expect(await installation.read("config")).toContain("Port 2233");

  await openSection(page, "History");
  await expect(page.getByRole("heading", { name: "Completed changes" })).toBeVisible();
  await expect(page.getByText("Connection change", { exact: true })).toBeVisible();

  expect(await clickAndAwait(page, "Restore config", { path: "/api/v1/history/restore" })).toBe(200);

  expect(await installation.read("config")).toBe(original);
});

test("中断した変更のファイルをあとから書き換えても、記録を破棄すると保存できるようになる", async ({ page, installation }) => {
  await openApplication(page, installation);
  const change = await leaveInterruptedChange(installation);
  const edited = `${await installation.read(change.writtenFile)}\nHost mirage\n\tHostName 192.0.2.24\n`;
  await installation.write(change.writtenFile, edited);
  const waiting = await installation.read(change.waitingFile);

  await openSection(page, "History");
  await expect(page.getByText(/^config was changed after the interruption/)).toBeVisible();
  await page.getByRole("button", { name: "Discard the record" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("listitem").filter({ hasText: change.writtenFile }).first()).toContainText("Neither before nor after");
  await expect(dialog.getByRole("listitem").filter({ hasText: change.waitingFile })).toContainText("As before");
  await dialog.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Interrupted change discarded", { exact: true })).toBeVisible();

  expect(await installation.read(change.writtenFile)).toBe(edited);
  expect(await installation.read(change.waitingFile)).toBe(waiting);
  for (const leftover of change.leftovers) await expect(installation.read(leftover)).rejects.toThrow(/ENOENT/);

  await openSection(page, "Connections");
  await page.getByRole("navigation", { name: "Connections" }).getByRole("button", { name: "bastion", exact: true }).click();
  await page.getByLabel("Port", { exact: true }).fill("2233");
  expect(await clickAndAwait(page, "Save", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);
});
