import { expect, openApplication, test } from "./support/environment";
import { cutOffTexts } from "./support/cutOffText";

// アドレスの終わりにあるポートと、同じ接続名を見分けるファイルの名前が切れると、どこが一致したか、どちらの接続先かが
// 分からない。
test("スマホの幅のコマンド検索で、見つかった接続先のアドレスとファイルが最後まで見える", async ({ page, installation }) => {
  const block = (hostName: string) => `Host r100\n  HostName ${hostName}\n  User deploy\n  Port 2222\n`;
  await installation.write("conf.d/20-production.conf", block("r100.birds.example.com"));
  await installation.write("conf.d/30-staging.conf", block("192.0.2.54"));
  await openApplication(page, installation);

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" });
  await palette.getByRole("searchbox").fill("2222");

  const connections = palette.getByRole("option", { name: /Connect to r100/ });
  await expect(connections).toHaveCount(2);
  for (const [index, file] of ["conf.d/20-production.conf:1", "conf.d/30-staging.conf:1"].entries()) {
    await expect(connections.nth(index)).toContainText(`deploy@r100.birds.example.com:2222 · ${file}`);
    expect(await cutOffTexts(connections.nth(index))).toEqual([]);
  }
});
