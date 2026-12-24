import { expect, openApplication, test } from "./support/environment";
import { firstLineOf } from "./support/firstLine";

// 名前と値、印と文の、縦の真ん中のずれとして許す大きさ（px）。フォントサイズの違いで1px前後ずれる。
const lineTolerancePx = 2;

test("スマホのAboutで、リンクになっているコミットも、名前と値が同じ高さに並ぶ", async ({ page, installation }) => {
  await page.route("**/api/v1/about", (route) => route.fulfill({ json: {
    version: "v1.0.0", revision: "abcdef0123456789abcdef0123456789abcdef0123", goVersion: "go1.27.5", os: "linux", arch: "amd64", manager: "unknown", executable: "/fixture/sshc",
  } }));
  await openApplication(page, installation);
  await page.goto(new URL("/about", page.url()).href);
  const commit = page.getByRole("link", { name: "abcdef0" });
  await expect(commit).toBeVisible();

  const name = await firstLineOf(page.locator("dt").filter({ hasText: /^Commit$/ }));
  const value = await firstLineOf(commit);
  expect(Math.abs(name.middle - value.middle)).toBeLessThanOrEqual(lineTolerancePx);
});

test("スマホのLicenseで、名前が折り返しても、開閉の印は名前の1行目の左に並ぶ", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/license", page.url()).href);
  await page.getByRole("searchbox").fill("androidx.compose.runtime");
  const summary = page.locator("summary").first();
  await expect(summary).toBeVisible();

  const name = await firstLineOf(summary.locator("span").filter({ hasText: /^androidx\.compose\.runtime:[\w-]+$/ }).last());
  const chevron = (await summary.locator("svg").boundingBox())!;
  expect(chevron.x + chevron.width).toBeLessThanOrEqual(name.left);
  expect(Math.abs(chevron.y + chevron.height / 2 - name.middle)).toBeLessThanOrEqual(lineTolerancePx);
});
