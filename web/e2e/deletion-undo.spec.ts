import type { Page } from "@playwright/test";
import { chooseConnectionAction } from "./support/connections";
import { clickAndAwait, expect, openApplication, openSection, test, type Installation } from "./support/environment";

const homeFile = "conf.d/10-home.conf";
const homeContents = "# the file server\nHost nas\n\tHostName 198.51.100.20\n\n# the printer\nHost printer\n\tHostName 198.51.100.30\n";

async function openConnections(page: Page, installation: Installation) {
  await openApplication(page, installation);
  await openSection(page, "Connections");
  return page.getByRole("navigation", { name: "Connections" });
}

function deletionNotice(page: Page) {
  return page.locator("[data-deletion-undo-toast]");
}

async function deleteNas(page: Page, installation: Installation) {
  await installation.write(homeFile, homeContents);
  const connections = await openConnections(page, installation);
  await connections.getByRole("button", { name: "nas", exact: true }).click();
  await chooseConnectionAction(page, "Delete…");
  expect(await clickAndAwait(page, "Delete it", { path: "/api/v1/config/save" })).toBe(200);
  await expect(deletionNotice(page)).toContainText("Deleted nas.");
  return connections;
}

test("brings a deleted connection back as it was from the notice", async ({ page, installation }) => {
  const connections = await deleteNas(page, installation);
  expect(await installation.read(homeFile)).not.toContain("Host nas");

  await deletionNotice(page).getByRole("button", { name: "Undo" }).click();

  await expect(page.getByText("Deletion undone.")).toBeVisible();
  await expect(connections.getByRole("button", { name: "nas", exact: true })).toBeVisible();
  expect(await installation.read(homeFile)).toBe(homeContents);
  await expect(deletionNotice(page)).toHaveCount(0);
});

test("does not undo a deletion once the file changed after it, and points to History", async ({ page, installation }) => {
  await deleteNas(page, installation);
  const changedLater = `${await installation.read(homeFile)}\nHost scanner\n\tHostName 198.51.100.40\n`;
  await installation.write(homeFile, changedLater);

  await deletionNotice(page).getByRole("button", { name: "Undo" }).click();

  await expect(page.getByText(/Could not undo: a file the deletion changed has changed since/)).toBeVisible();
  expect(await installation.read(homeFile)).toBe(changedLater);
});

test("brings a deleted group back with its Include line", async ({ page, installation }) => {
  await openConnections(page, installation);
  const groups = page.getByRole("navigation", { name: "Groups" });
  await groups.getByRole("button", { name: "New group" }).click();
  const create = page.getByRole("dialog", { name: "New group" });
  await create.getByLabel("Name").fill("lab");
  await create.getByRole("button", { name: "Create" }).click();
  await expect(groups.getByRole("button", { name: "lab", exact: true })).toBeVisible();
  const withGroup = await installation.read("config");

  await groups.getByRole("button", { name: "lab", exact: true }).hover();
  await groups.getByRole("button", { name: "Actions for lab" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page.getByRole("dialog", { name: "Delete lab?" }).getByRole("button", { name: "Delete group" }).click();
  await expect(groups.getByRole("button", { name: "lab", exact: true })).toHaveCount(0);
  await deletionNotice(page).getByRole("button", { name: "Undo" }).click();

  await expect(groups.getByRole("button", { name: "lab", exact: true })).toBeVisible();
  expect(await installation.read("config")).toBe(withGroup);
});
