import { cutOffTexts } from "./support/cutOffText";
import { expect, openApplication, test } from "./support/environment";

// スマホの組み方で、接続先の詳細の見出し（connections/ConnectionSummary.tsx）を確かめる。

test("空白の無い長い接続名でも、詳細の見出しに最後まで見える", async ({ page, installation }) => {
  const name = "pelican_production_kubernetes_node_pool_standby_replica_west_002";
  await installation.write("conf.d/20-pelican.conf", `Host ${name}\n\tHostName 203.0.113.40\n\tUser ops\n`);
  await openApplication(page, installation);
  await page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "Connections", exact: true }).tap();
  await page.getByRole("button", { name, exact: true }).tap();

  const heading = page.locator("[data-connection-summary]").getByRole("heading", { name, exact: true });
  await expect(heading).toBeVisible();
  expect(await cutOffTexts(heading)).toEqual([]);
});
