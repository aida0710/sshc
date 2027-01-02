import type { Page } from "@playwright/test";
import { clickAndAwait, expect, openApplication, test, type Installation } from "./support/environment";
import { metadataSchemaVersion } from "./support/settings";

// スマホの組み方では、一覧と右側の枠を1つずつ出す。PC で右側の枠とグループの列に出る注意は、一覧の上に出す。

const list = (page: Page) => page.getByRole("navigation", { name: "Connections" });
const fold = (page: Page, summary: string) => list(page).getByText(summary, { exact: true });

const orphans = [
  { identity: { path: "config", alias: "retired" }, tags: ["ci"] },
  { identity: { path: "config", alias: "pelican" }, colour: "#f97316" },
];

async function writeOrphans(installation: Installation): Promise<void> {
  await installation.write("sshc/metadata.json", JSON.stringify({ schemaVersion: metadataSchemaVersion, presets: [{ id: "default" }], hosts: orphans }));
}

// writeNotices は、どのグループにも入っていないフォルダ、2か所で宣言された接続名、接続先が無くなった設定を書く。
async function writeNotices(installation: Installation): Promise<void> {
  await installation.write("connections/old/10-old.conf", "Host legacy\n\tHostName 192.0.2.99\n");
  await installation.write("conf.d/20-copy.conf", "Host bastion\n\tHostName 203.0.113.20\n");
  await writeOrphans(installation);
}

async function openConnections(page: Page): Promise<void> {
  await page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "Connections", exact: true }).click();
  await expect(page).toHaveURL(/\/connections/);
}

test("Homeの警告から開いた一覧の上に、注意が種類ごとの件数で折りたたまれ、押すと中身が出る", async ({ page, installation }) => {
  await writeNotices(installation);
  await openApplication(page, installation);
  await page.getByRole("button", { name: "Open Connections", exact: true }).click();

  const undeclaredFolder = list(page).getByText("connections/old/ is not read: no Include line names it.");
  const duplicate = list(page).getByText(/^bastion is declared in both/);
  const retired = list(page).getByText("retired in config");
  await expect(fold(page, "Folder checks: 1")).toBeVisible();
  for (const contents of [undeclaredFolder, duplicate, retired]) await expect(contents).toBeHidden();

  await fold(page, "Folder checks: 1").click();
  await expect(undeclaredFolder).toBeVisible();
  // 接続先が無くなった設定は、関連付け直す欄のほかに、警告にも1件ずつ入る（PC と同じ）。
  await fold(page, "Warnings (3)").click();
  await expect(duplicate).toBeVisible();
  await fold(page, "Settings without a connection: 2").click();
  await expect(retired).toBeVisible();
});

test("注意が無ければ、一覧の上に何も出ない", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openConnections(page);

  await expect(list(page).getByRole("button", { name: "bastion", exact: true })).toBeVisible();
  await expect(list(page).locator("details")).toHaveCount(0);
});

test("一覧の上から、フォルダをグループに追加し、接続先の無い設定を関連付け直し、破棄できる", async ({ page, installation }) => {
  await writeNotices(installation);
  await openApplication(page, installation);
  await openConnections(page);

  await fold(page, "Folder checks: 1").click();
  expect(await clickAndAwait(page, "Make it a group", { path: "/api/v1/config/save" })).toBe(200);
  await expect(list(page).getByRole("button", { name: "legacy", exact: true })).toBeVisible();
  await expect(fold(page, "Folder checks: 1")).toHaveCount(0);

  await fold(page, "Settings without a connection: 2").click();
  await list(page).getByLabel("Re-associate retired with").selectOption("conf.d/10-home.conf\u0000nas");
  expect(await clickAndAwait(page, "Re-associate retired", { path: "/api/v1/config/save" })).toBe(200);
  await expect(fold(page, "Settings without a connection: 1")).toBeVisible();
  expect(await clickAndAwait(page, "Discard pelican settings", { path: "/api/v1/config/save" })).toBe(200);
  await expect(list(page).getByText(/^Settings without a connection/)).toHaveCount(0);

  const saved = JSON.parse(await installation.read("sshc/metadata.json")) as { hosts: unknown[] };
  expect(saved.hosts).toEqual([expect.objectContaining({ identity: { path: "conf.d/10-home.conf", alias: "nas" }, tags: ["ci"] })]);
});

test("一覧の上からの操作を断られると、理由が画面に見え、消せる", async ({ page, installation }) => {
  await writeNotices(installation);
  await openApplication(page, installation);
  await openConnections(page);
  await page.route("**/api/v1/config/save", (route) => route.fulfill({
    status: 409, json: { code: "metadata_changed", message: "metadata changed since it was loaded; reload before saving" },
  }));

  await fold(page, "Settings without a connection: 2").click();
  await list(page).getByRole("button", { name: "Discard pelican settings", exact: true }).click();
  const refusal = page.getByRole("main").getByRole("alert").filter({ hasText: "sshc settings changed in another window, the CLI or sync" });
  await expect(refusal).toHaveCount(1);
  await expect(refusal).toBeInViewport();
  await refusal.getByRole("button", { name: "Hide this notice", exact: true }).click();
  await expect(refusal).toHaveCount(0);
});

test("注意を全部開いても、一覧の最後の接続先までスクロールして押せる", async ({ page, installation }) => {
  await writeNotices(installation);
  await installation.write("conf.d/30-fleet.conf", Array.from({ length: 12 }, (_, index) => `Host dunlin-${String(index + 1).padStart(2, "0")}\n\tHostName 198.51.100.${index + 1}\n`).join("\n"));
  await openApplication(page, installation);
  await openConnections(page);
  for (const summary of ["Folder checks: 1", "Warnings (3)", "Settings without a connection: 2"]) await fold(page, summary).click();

  await list(page).getByRole("button", { name: "nas", exact: true }).click();
  await expect(page.getByRole("heading", { name: "nas" })).toBeVisible();
});

test("検索に合う接続先が無いときも、接続先が1つも無いときも、注意は出たままになる", async ({ page, installation }) => {
  await writeOrphans(installation);
  await openApplication(page, installation);
  await openConnections(page);
  await list(page).getByRole("searchbox").fill("no-such-connection");
  await expect(list(page).getByText("No connection matches this filter.")).toBeVisible();
  await expect(fold(page, "Settings without a connection: 2")).toBeVisible();

  await installation.write("config", "");
  await installation.write("conf.d/10-home.conf", "");
  await page.reload();
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: /^Add connection/ }).filter({ visible: true }).first()).toBeVisible();
  await expect(main.getByText("Settings without a connection: 2", { exact: true })).toBeVisible();
});

test("開いた接続先に未保存の変更があるあいだは、接続先の無い設定の操作を押せず、理由が出る", async ({ page, installation }) => {
  await writeOrphans(installation);
  await openApplication(page, installation);
  await openConnections(page);
  await list(page).getByRole("button", { name: "bastion", exact: true }).click();
  const main = page.getByRole("main");
  const discard = main.getByRole("button", { name: "Discard pelican settings", exact: true });
  await main.getByText("Settings without a connection: 2", { exact: true }).click();
  await expect(discard).toBeEnabled();

  await main.getByRole("textbox", { name: "Port", exact: true }).fill("2223");
  await expect(main.getByText("Save or discard your unsaved changes first.")).toBeVisible();
  await expect(discard).toBeDisabled();
  await expect(main.getByRole("button", { name: "Re-associate retired", exact: true })).toBeDisabled();
});

test("グループの一覧には、一覧の上と同じフォルダの確認を重ねて出さない", async ({ page, installation }) => {
  await writeNotices(installation);
  await openApplication(page, installation);
  await openConnections(page);
  await expect(fold(page, "Folder checks: 1")).toBeVisible();

  await page.getByRole("main").getByRole("button", { name: "Group: All" }).click();
  const sheet = page.getByRole("dialog", { name: "Groups" });
  await expect(sheet.getByRole("button", { name: "New group", exact: true })).toBeVisible();
  await expect(sheet.getByText(/^Folder checks/)).toHaveCount(0);
});
