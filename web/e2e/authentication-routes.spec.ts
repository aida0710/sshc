import type { Page } from "@playwright/test";
import { callEngine } from "./support/engineRequest";
import { clickAndAwait, expect, openApplication, openSection, test, type Installation } from "./support/environment";
import { createGroups, groupList } from "./support/groups";

// seedLab は、グループ lab の2台（r100、mirage）と踏み台の bastion を作り、2台に同じパスワードを割り当てる。
// mirage は jump を経由する。
async function seedLab(page: Page, installation: Installation, jump = "bastion") {
  await openApplication(page, installation);
  await createGroups(page, ["lab"]);
  await installation.write("connections/lab/r100.conf", "Host r100\n\tHostName 192.0.2.10\n");
  await installation.write("connections/lab/mirage.conf", `Host mirage\n\tHostName 192.0.2.21\n\tUser ops\n\tProxyJump ${jump}\n`);
  await callEngine(page, { method: "PUT", path: "/api/v1/credentials/password/lab-shared", body: { secret: "fixture-password" } });
  for (const subject of ["r100", "mirage"]) {
    await callEngine(page, { method: "PUT", path: "/api/v1/credentials/password/assign", body: { subject, name: "lab-shared" } });
  }
  // 画面の外で書いたファイルを読み直す。
  await page.reload();
  await openSection(page, "Connections");
}

const list = (page: Page) => page.getByRole("navigation", { name: "Connections" });
const stopped = (page: Page) => page.getByText(/The saved password is not used because the destination settings changed/);

test("changing a group's default user asks about the connections it moves, and goes on using their passwords", async ({ page, installation }) => {
  await seedLab(page, installation);
  await groupList(page).getByRole("button", { name: "lab", exact: true }).click();
  await page.getByRole("region", { name: "lab", exact: true }).getByLabel("User").fill("deploy");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  const question = page.getByRole("dialog", { name: /Destinations changed by this save/ });
  // 自分でユーザー名を書いている mirage の行き先は変わらない。
  await expect(question.getByRole("listitem")).toHaveCount(1);
  await expect(question.getByRole("listitem")).toContainText("deploy@192.0.2.10:22");
  expect(await clickAndAwait(page, "Save and keep using them", { path: "/api/v1/config/save" })).toBe(200);
  await expect(question).toBeHidden();

  await list(page).getByRole("button", { name: "r100", exact: true }).click();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  await expect(stopped(page)).toHaveCount(0);
});

test("moving a jump host lists what goes through it, and can be saved without using their passwords", async ({ page, installation }) => {
  await seedLab(page, installation);
  await list(page).getByRole("button", { name: "bastion", exact: true }).click();
  await page.getByLabel("Host name or IP address").fill("198.51.100.99");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  const question = page.getByRole("dialog", { name: /Destinations changed by this save/ });
  await expect(question.getByRole("listitem")).toHaveCount(1);
  await expect(question.getByRole("listitem")).toContainText("mirage");
  await expect(question.getByRole("listitem")).toContainText("ops@198.51.100.99:2222 › ops@192.0.2.21:22");
  expect(await clickAndAwait(page, "Save without using them", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);

  await list(page).getByRole("button", { name: "mirage", exact: true }).click();
  await expect(stopped(page)).toBeVisible();
});

test("cancelling the question writes nothing and keeps the draft", async ({ page, installation }) => {
  await seedLab(page, installation);
  await list(page).getByRole("button", { name: "mirage", exact: true }).click();
  await page.getByLabel("Connect through").selectOption("None (connect directly)");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

  await expect(page.getByText("You cancelled the destination check, so nothing was saved.")).toBeVisible();
  await expect(page.getByLabel("Connect through")).toHaveValue("");
  expect(await installation.read("connections/lab/mirage.conf")).toContain("ProxyJump bastion");
});

test("同じ名前の接続先のあるファイルをIncludeに追加すると、行き先が変わる接続先のパスワードを使い続けるかを尋ねる", async ({ page, installation }) => {
  await installation.write("drafts/30-lab.conf", "Host bastion\n\tHostName 198.51.100.99\n");
  await seedLab(page, installation);
  const entryBefore = await installation.read("config");
  await openSection(page, "Config");
  await page.getByRole("button", { name: "drafts/30-lab.conf", exact: true }).click();
  await page.getByRole("button", { name: "Actions for drafts/30-lab.conf" }).click();
  await page.getByRole("menuitem", { name: "Add to Include" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();

  const question = page.getByRole("dialog", { name: /Destinations changed by this save/ });
  await expect(question.getByRole("listitem")).toHaveCount(1);
  await expect(question.getByRole("listitem")).toContainText("mirage");
  await expect(question.getByRole("listitem")).toContainText("ops@198.51.100.99:2222 › ops@192.0.2.21:22");
  expect(await installation.read("config")).toBe(entryBefore);
  expect(await clickAndAwait(page, "Save and keep using them", { path: "/api/v1/config/save" })).toBe(200);
  await expect(question).toBeHidden();
  expect(await installation.read("config")).toContain("Include drafts/30-lab.conf");
});

test("踏み台に書いてある名前の接続先を作ると、そこを通る接続先のパスワードを使い続けるかを尋ねる", async ({ page, installation }) => {
  await seedLab(page, installation, "pelican");
  await page.getByRole("button", { name: "Add connection", exact: true }).first().click();
  const form = page.getByRole("form", { name: "New connection" });
  await form.getByLabel("Connection name").fill("pelican");
  await form.getByLabel("Host name or IP address").fill("198.51.100.7");
  await form.getByLabel("Authentication method").selectOption({ label: "Enter when connecting" });
  await form.getByRole("button", { name: "Create connection" }).click();

  const question = page.getByRole("dialog", { name: /Destinations changed by this save/ });
  await expect(question.getByRole("listitem")).toHaveCount(1);
  await expect(question.getByRole("listitem")).toContainText("mirage");
  expect(await installation.read("config")).not.toContain("Host pelican");
  expect(await clickAndAwait(page, "Save and keep using them", { path: "/api/v1/connections" })).toBe(201);

  await list(page).getByRole("button", { name: "mirage", exact: true }).click();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  await expect(stopped(page)).toHaveCount(0);
});

test("履歴の復元で行き先が変わる接続先のパスワードを使い続けるかを尋ねる", async ({ page, installation }) => {
  await seedLab(page, installation);
  await list(page).getByRole("button", { name: "bastion", exact: true }).click();
  await page.getByLabel("Host name or IP address").fill("198.51.100.99");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const question = page.getByRole("dialog", { name: /Destinations changed by this save/ });
  await expect(question).toBeVisible();
  expect(await clickAndAwait(page, "Save and keep using them", { path: "/api/v1/connections", method: "PATCH" })).toBe(200);
  await expect(question).toBeHidden();

  await openSection(page, "History");
  await page.getByText(/^\d+ files$/).first().click();
  await page.getByRole("button", { name: "Restore config" }).first().click();
  await expect(question.getByRole("listitem")).toContainText("mirage");
  expect(await clickAndAwait(page, "Save and keep using them", { path: "/api/v1/history/restore" })).toBe(200);

  await openSection(page, "Connections");
  await list(page).getByRole("button", { name: "mirage", exact: true }).click();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
  await expect(stopped(page)).toHaveCount(0);
});
