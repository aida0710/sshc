import { expect, masterPassword, openApplication, openSection, test } from "./support/environment";

test("open tabs enter again by themselves after the engine restarted", async ({ page, context, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Connections");
  const other = await context.newPage();
  await other.goto(new URL("/keys", installation.url).href);
  await expect(other.getByRole("heading", { name: "Keys", exact: true, level: 2 })).toBeVisible();

  await installation.restartEngine();

  // 起動し直したエンジンの Vault はロックされているので、タブはセッションの終わりではなくロックの解除を求める。
  await Promise.all([page, other].map((tab) =>
    expect(tab.getByLabel("Master password", { exact: true })).toBeVisible({ timeout: 20_000 })));

  await other.getByLabel("Master password", { exact: true }).fill(masterPassword);
  await other.getByRole("button", { name: "Open", exact: true }).click();
  await expect(other.getByRole("heading", { name: "Keys", exact: true, level: 2 })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Connections" })).toBeVisible();
});
