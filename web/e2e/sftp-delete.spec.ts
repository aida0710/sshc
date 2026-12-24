import { sftpHostPicker } from "./support/sftp";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { RemoteEntry } from "../src/sftp/api";
import { changeDisplayLanguage, expect, openApplication, openSection, test } from "./support/environment";
import { chooseEntryOnPhone, connectSFTPHost, openSecondSFTPPane } from "./support/sftp";

// Fixture paths and metadata let us inspect destructive controls without a live SSH connection.
const deletionEntries: RemoteEntry[] = [
  { name: "old-project", path: "/work/old-project", type: "directory", size: 0, mode: "0755", modifiedAt: "2026-10-07T06:00:00Z", revision: "folder-v1" },
  { name: "notes.txt", path: "/work/notes.txt", type: "file", size: 2048, mode: "0644", modifiedAt: "2026-10-07T06:00:00Z", revision: "file-v1" },
  { name: "current", path: "/work/current", type: "symlink", size: 0, mode: "0777", modifiedAt: "2026-10-07T06:00:00Z", revision: "link-v1", linkTarget: "old-project", targetType: "directory" },
];

const deletionLayouts = [
  { name: "desktop", width: 1280, height: 800, secondPane: false, mobile: false },
  { name: "compact", width: 1280, height: 800, secondPane: true, mobile: false },
  { name: "mobile", width: 390, height: 800, secondPane: false, mobile: true },
  { name: "narrow", width: 360, height: 800, secondPane: false, mobile: true },
];

for (const layout of deletionLayouts) {
  test(`offers confirmed deletion of files, folders and multiple entries in the ${layout.name} layout`, async ({ page, installation }) => {
    await page.setViewportSize({ width: layout.width, height: layout.height });
    const deletionRequests: string[] = [];
    await page.route("**/api/v1/sftp/bastion/entries**", (route) => route.fulfill({ json: { path: "/work", entries: deletionEntries } }));
    await page.route("**/api/v1/sftp/transfers", async (route) => {
      if (route.request().method() === "GET") {
        await route.continue();
        return;
      }
      deletionRequests.push(route.request().postData() ?? "");
      await route.abort();
    });
    await openApplication(page, installation);
    if (layout.mobile) await page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "SFTP", exact: true }).click();
    else await openSection(page, "SFTP");
    await connectSFTPHost(page, "bastion");
    if (layout.secondPane) await openSecondSFTPPane(page, "New tab", "Local");
    const pane = page.getByRole("tabpanel").first();
    const choose = async (name: string, checkboxName: string) => {
      if (layout.mobile) await chooseEntryOnPhone(pane, name);
      else await pane.getByRole("checkbox", { name: checkboxName, exact: true }).check();
    };

    for (const entry of deletionEntries) {
      await choose(entry.name, `Select ${entry.name}`);
      await expect(pane.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
      const actions = pane.getByRole("button", { name: `Actions for ${entry.name}`, exact: true });
      await expect(actions).toBeVisible();
      if (layout.mobile) expect((await actions.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await actions.click();
      await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Delete 1 item from bastion?", exact: true });
      await expect(dialog).toContainText(entry.path);
      if (entry.type === "directory") await expect(dialog).toContainText("Folders and everything inside them will be deleted.");
      else await expect(dialog).not.toContainText("Folders and everything inside them will be deleted.");
      await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await pane.getByRole("button", { name: "Clear selection", exact: true }).click();
    }

    for (const entry of deletionEntries) await choose(entry.name, `Select ${entry.name}`);
    await pane.getByRole("button", { name: "Actions for 3 selected items", exact: true }).click();
    await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Delete 3 items from bastion?", exact: true });
    for (const entry of deletionEntries) await expect(dialog).toContainText(entry.path);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();

    const visualDirectory = process.env.SSHC_VISUAL_DIR;
    if (visualDirectory !== undefined) {
      await mkdir(visualDirectory, { recursive: true });
      await changeDisplayLanguage(page, "ja");
      await connectSFTPHost(page, "bastion", pane);
      for (const entry of deletionEntries) await choose(entry.name, `${entry.name}を選択`);
      await expect(pane.getByRole("button", { name: "削除", exact: true })).toHaveCount(0);
      await pane.getByRole("button", { name: "選択した3件の操作", exact: true }).click();
      await expect(page.getByRole("menuitem", { name: "削除", exact: true })).toBeVisible();
      await page.screenshot({ path: join(visualDirectory, `${layout.name}-menu-ja.png`), animations: "disabled" });
      await page.getByRole("menuitem", { name: "削除", exact: true }).click();
      await expect(page.getByRole("dialog")).toContainText("フォルダ内の項目もすべて削除されます。");
      await page.screenshot({ path: join(visualDirectory, `${layout.name}-confirmation-ja.png`), animations: "disabled" });
      await page.getByRole("dialog").getByRole("button", { name: "キャンセル", exact: true }).click();
    }
    expect(deletionRequests).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(layout.width);
  });
}

test("requires confirmation for engine-local deletion through the menu and keyboard", async ({ page, installation }) => {
  await installation.write("local-delete/notes.txt", "keep until confirmed");
  await installation.write("local-delete/project/child.txt", "nested content");
  const mutations: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && new URL(request.url()).pathname.startsWith("/api/v1/sftp/")) {
      mutations.push(new URL(request.url()).pathname);
    }
  });
  await openApplication(page, installation);
  await openSection(page, "SFTP");
  const pane = page.getByRole("tabpanel");
  await (await sftpHostPicker(page, pane)).click();
  await page.getByRole("dialog").getByText("Local", { exact: true }).click();
  await pane.getByRole("button", { name: "Edit local path", exact: true }).click();
  const pathInput = pane.getByRole("textbox", { name: "Engine filesystem path", exact: true });
  await pathInput.fill(join(installation.home, ".ssh", "local-delete"));
  await pathInput.press("Enter");
  await pane.getByRole("checkbox", { name: "Select notes.txt", exact: true }).check();
  await pane.getByRole("checkbox", { name: "Select project", exact: true }).check();
  await expect(pane.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
  await pane.getByRole("button", { name: "Actions for 2 selected items", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Delete 2 local entries?", exact: true });
  await expect(dialog).toContainText("machine running the sshc engine");
  await expect(dialog).toContainText("Folders and everything inside them will be deleted.");
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  expect(mutations).toEqual([]);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await installation.read("local-delete/notes.txt")).toBe("keep until confirmed");
  expect(await installation.read("local-delete/project/child.txt")).toBe("nested content");

  await pane.getByRole("row", { name: /notes.txt/ }).press("Delete");
  await expect(dialog).toBeVisible();
  expect(mutations).toEqual([]);
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(pane.getByRole("checkbox", { name: "Select notes.txt", exact: true })).toHaveCount(0);
  await expect(pane.getByRole("checkbox", { name: "Select project", exact: true })).toHaveCount(0);
  await expect(installation.read("local-delete/notes.txt")).rejects.toMatchObject({ code: "ENOENT" });
  await expect(installation.read("local-delete/project/child.txt")).rejects.toMatchObject({ code: "ENOENT" });
  expect(mutations).toEqual(["/api/v1/sftp/local/delete-plan", "/api/v1/sftp/local/delete"]);
});
