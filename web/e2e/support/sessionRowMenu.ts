import type { Locator, Page } from "@playwright/test";
import { expect } from "./environment";

// openSessionRowMenu は、サイドバーのセッションの行を右クリックして、行のメニューを開く。マウスで操作する PC の画面の
// 行は［…］の代わりに［複製］を出すので、右クリックがメニューの入口になる。row は、行の名前か行（li）で、
// 省くと最初の行を開く。
export async function openSessionRowMenu(page: Page, row?: string | Locator): Promise<void> {
  const rows = page.getByRole("navigation", { name: "Primary" }).getByRole("list", { name: "Open sessions" }).locator(":scope > li");
  const target = typeof row === "string" ? rows.filter({ has: page.getByRole("button", { name: row, exact: true }) }) : row ?? rows.first();
  await target.locator(":scope > div > button[aria-describedby]").click({ button: "right" });
  await expect(page.getByRole("menu")).toBeVisible();
}
