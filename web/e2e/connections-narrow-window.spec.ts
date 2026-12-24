import type { Page } from "@playwright/test";
import { setScreenWidth } from "./support/choiceFit";
import { expect, openApplication, openSection, test, type Installation } from "./support/environment";
import { createGroups, groupList, openGroupMenu } from "./support/groups";

// 一覧と編集画面を並べると、編集画面の選択肢の字が切れる幅の PC のウィンドウでは、開いているほうだけを出す。
const narrowWindow = 800;
const wideWindow = 1280;

const list = (page: Page) => page.getByRole("navigation", { name: "Connections" });
const backToList = (page: Page) => page.getByRole("button", { name: "Back to connections", exact: true });
const hostName = (page: Page) => page.getByRole("textbox", { name: "Host name or IP address", exact: true });
const groupUser = (page: Page) => page.getByRole("textbox", { name: "User", exact: true });
const discardChanges = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "Discard changes", exact: true });

async function openConnections(page: Page, installation: Installation, width: number) {
  await openApplication(page, installation);
  await setScreenWidth(page, width);
  await openSection(page, "Connections");
  await expect(list(page).getByRole("button", { name: "bastion", exact: true })).toBeVisible();
}

test("in a narrow window, an opened connection takes the list's place, and the way back returns to the list", async ({ page, installation }) => {
  await openConnections(page, installation, narrowWindow);
  await expect(backToList(page)).toHaveCount(0);

  await list(page).getByRole("button", { name: "bastion", exact: true }).click();
  await expect(hostName(page)).toBeVisible();
  await expect(list(page)).toBeHidden();
  await backToList(page).click();
  await expect(list(page).getByRole("button", { name: "bastion", exact: true })).toBeVisible();
  await expect(hostName(page)).toHaveCount(0);

  await page.getByRole("button", { name: "Add connection", exact: true }).click();
  await expect(list(page)).toBeHidden();
  await backToList(page).click();
  await expect(list(page)).toBeVisible();
});

test("the keyboard goes from a row to the way back, and returns to the same row", async ({ page, installation }) => {
  await openConnections(page, installation, narrowWindow);
  const row = list(page).getByRole("button", { name: "bastion", exact: true });
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(hostName(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(backToList(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row).toBeFocused();
});

test("an edit being typed is kept while the window is narrowed and widened, and leaving it is asked about", async ({ page, installation }) => {
  await openConnections(page, installation, wideWindow);
  await list(page).getByRole("button", { name: "bastion", exact: true }).click();
  await hostName(page).fill("203.0.113.77");
  await expect(list(page)).toBeVisible();

  await setScreenWidth(page, narrowWindow);
  await expect(list(page)).toBeHidden();
  await expect(hostName(page)).toHaveValue("203.0.113.77");
  await expect(hostName(page)).toBeFocused();
  await backToList(page).click();
  await page.getByRole("button", { name: "Keep editing", exact: true }).click();

  await setScreenWidth(page, wideWindow);
  await expect(list(page)).toBeVisible();
  await expect(backToList(page)).toHaveCount(0);
  await expect(hostName(page)).toHaveValue("203.0.113.77");
});

// widenSideColumns は、サイドバーとグループの列を広げておく。グループの列は幅1280px以上のウィンドウで一覧の横に出るので、
// グループの列があって編集画面が狭いのは、この2つを広げたときである。
const roomBesideWideColumns = { wide: 1600, narrow: wideWindow };
async function widenSideColumns(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("sshc.navigation.width", "384");
    localStorage.setItem("sshc.connections.groups-width.v1", "300");
  });
}

// openGroupsAndConnections は、work と lab のグループを作り、幅 width で接続先の一覧を出す。
async function openGroupsAndConnections(page: Page, installation: Installation, width: number) {
  await openApplication(page, installation);
  await createGroups(page, ["work", "lab"]);
  await setScreenWidth(page, width);
}

// 広いウィンドウでは、絞り込んだグループの設定が一覧の横に出る。
async function typeGroupUserThenNarrow(page: Page, installation: Installation, { wide, narrow } = { wide: wideWindow, narrow: narrowWindow }) {
  await openGroupsAndConnections(page, installation, wide);
  await groupList(page).getByRole("button", { name: "work", exact: true }).click();
  await expect(list(page)).toBeVisible();
  await groupUser(page).fill("deploy");
  await setScreenWidth(page, narrow);
  await expect(groupUser(page)).toHaveValue("deploy");
  await expect(list(page)).toBeHidden();
}

test("a group's settings being typed stay open and take the list's place when the window is narrowed, also once they are back to what is saved", async ({ page, installation }) => {
  await openGroupsAndConnections(page, installation, wideWindow);
  await groupList(page).getByRole("button", { name: "work", exact: true }).click();
  const save = page.getByRole("button", { name: /^Save/ });
  await groupUser(page).fill("ops");
  await save.click();
  await expect(save).toHaveCount(0);

  await groupUser(page).fill("ops2");
  await setScreenWidth(page, narrowWindow);
  await expect(list(page)).toBeHidden();
  await expect(groupUser(page)).toBeFocused();
  await page.keyboard.press("Backspace");
  await expect(save).toHaveCount(0);
  await page.keyboard.type("3");
  await expect(groupUser(page)).toHaveValue("ops3");

  await setScreenWidth(page, wideWindow);
  await expect(list(page)).toBeVisible();
  await expect(groupUser(page)).toHaveValue("ops3");
  await setScreenWidth(page, narrowWindow);

  await backToList(page).click();
  await discardChanges(page).click();
  await expect(list(page).getByRole("button", { name: "Group: work" })).toBeVisible();
});

test("a group's settings being typed are kept when the window becomes as narrow as a phone", async ({ page, installation }) => {
  await typeGroupUserThenNarrow(page, installation);
  await setScreenWidth(page, 600);
  await expect(groupUser(page)).toHaveValue("deploy");
  await setScreenWidth(page, wideWindow);
  await expect(groupUser(page)).toHaveValue("deploy");
});

test("Edit on another group opens it in a narrow window, after the settings being typed are discarded", async ({ page, installation }) => {
  await widenSideColumns(page);
  await typeGroupUserThenNarrow(page, installation, roomBesideWideColumns);
  await openGroupMenu(page, "lab");
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await discardChanges(page).click();
  await expect(page.getByRole("heading", { name: "lab", exact: true })).toBeVisible();
  await expect(groupUser(page)).toHaveValue("");
});

test("choosing a group in a narrow window leads from an opened connection to the group's list, and asks about an edit being typed", async ({ page, installation }) => {
  await widenSideColumns(page);
  await openGroupsAndConnections(page, installation, roomBesideWideColumns.narrow);
  await list(page).getByRole("button", { name: "bastion", exact: true }).click();
  await hostName(page).fill("203.0.113.77");
  await groupList(page).getByRole("button", { name: "work", exact: true }).click();
  await page.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(hostName(page)).toHaveValue("203.0.113.77");

  await groupList(page).getByRole("button", { name: "work", exact: true }).click();
  await discardChanges(page).click();
  await expect(hostName(page)).toHaveCount(0);
  await expect(list(page)).toBeVisible();
  await expect(list(page).getByRole("button", { name: "bastion", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "Add connection", exact: true }).click();
  await expect(list(page)).toBeHidden();
  await groupList(page).getByRole("button", { name: "All", exact: true }).click();
  await expect(list(page).getByRole("button", { name: "bastion", exact: true })).toBeVisible();
});

test("the keyboard returns to the list when what opened the editor is gone", async ({ page, installation }) => {
  await openGroupsAndConnections(page, installation, narrowWindow);
  await page.getByRole("button", { name: "Add connection", exact: true }).press("Enter");
  await backToList(page).press("Enter");
  await expect(list(page)).toBeFocused();

  await list(page).getByRole("button", { name: "Group: All" }).press("Enter");
  await page.getByRole("dialog", { name: "Groups" }).getByRole("button", { name: "Actions for work" }).press("Enter");
  await page.getByRole("menuitem", { name: "Edit" }).press("Enter");
  await backToList(page).press("Enter");
  await expect(list(page)).toBeFocused();

  await list(page).getByRole("button", { name: "Group: work" }).click();
  await page.getByRole("dialog", { name: "Groups" }).getByRole("button", { name: /^All/ }).click();
  await list(page).getByRole("button", { name: "bastion", exact: true }).click();
  await page.reload();
  await backToList(page).press("Enter");
  await expect(list(page)).toBeFocused();
});
