import type { Page } from "@playwright/test";

// splitWithMenu は、使っているペインの見出しの［…］から、title のセッションをそのペインの右か下に並べる。
export async function splitWithMenu(page: Page, title: string, edge: "right" | "below" = "right") {
  await page.locator('[data-pane-active="true"]').getByRole("button", { name: "More terminal actions", exact: true }).click();
  await page.getByRole("menuitem", { name: edge === "right" ? "Show in split view on the right" : "Show in split view below", exact: true }).click();
  await page.getByRole("dialog", { name: "Choose a session to split" }).getByRole("button", { name: title, exact: true }).click();
}
