import type { Page } from "@playwright/test";
import { expect, openApplication, test } from "./support/environment";

// スマホで指で押すものに付ける、最小の高さ（px）。
const touchTargetPx = 40;

async function notificationSoundButtonHeight(page: Page, baseURL: string): Promise<number> {
  await page.goto(new URL("/settings/notifications", baseURL).href);
  const box = await page.getByRole("button", { name: "Play the notification sound", exact: true }).boundingBox();
  if (box === null) throw new Error("the button is not drawn");
  return box.height;
}

test("Settingsのボタンは、スマホでは指で押せる高さになり、PCではほかの画面のボタンと同じ高さになる", async ({ page, installation }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await openApplication(page, installation);
  expect(await notificationSoundButtonHeight(page, page.url())).toBeGreaterThanOrEqual(touchTargetPx);

  await page.setViewportSize({ width: 1280, height: 800 });
  expect(await notificationSoundButtonHeight(page, page.url())).toBeLessThan(touchTargetPx);
});
