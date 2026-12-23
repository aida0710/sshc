import { expect, openApplication, openSection, test } from "./support/environment";
import { standardPresetMetadata } from "./support/settings";

test("選んださし色は、ロックしたあとも、ロック画面を開き直しても変わらない", async ({ page, installation }) => {
  const color = "#3fa86b"; // palette-exempt: さし色に選んだ自分の色の見本
  await installation.write("sshc/metadata.json", standardPresetMetadata({ appearance: { accent: color } }));
  await openApplication(page, installation);
  const shownAccent = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--ui-accent").trim());
  await expect.poll(shownAccent).toBe(color);

  await openSection(page, "Account passwords");
  await page.getByRole("button", { name: "Lock sshc" }).click();
  await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
  expect(await shownAccent()).toBe(color);

  await page.reload();
  await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
  expect(await shownAccent()).toBe(color);
});
