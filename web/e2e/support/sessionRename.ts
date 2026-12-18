import type { Locator, Page } from "@playwright/test";
import { expect } from "./environment";

// expectRenameKeepsRowShape は、セッションの行で名前の欄を開いても、行の高さが変わらず、名前の下の行（接続先か状態）が
// 見えたままであることを確かめる。openRename は、渡した行で名前の欄を開く（PC はダブルクリック、スマホは［…］）。
export async function expectRenameKeepsRowShape(page: Page, openRename: (row: Locator) => Promise<void>): Promise<void> {
  const navigation = page.getByRole("navigation", { name: "Primary" });
  const row = navigation.getByRole("list", { name: "Open sessions" }).locator(":scope > li").first();
  const secondLine = row.locator("[data-session-destination], [data-session-status-text], [data-program-status-text]");
  await expect(secondLine).toBeVisible();
  const before = await row.boundingBox();

  await openRename(row);
  const input = row.getByRole("textbox", { name: /^New name for / });
  await expect(input).toBeFocused();
  await expect(secondLine).toBeVisible();
  const during = await row.boundingBox();

  expect(before).not.toBeNull();
  expect(during).not.toBeNull();
  if (before === null || during === null) return;
  expect(during.height).toBe(before.height);
}
