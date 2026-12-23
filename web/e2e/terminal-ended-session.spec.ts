import { expect, openApplication, openLocalShell, openSection, test } from "./support/environment";
import { drawnRows, selectionMarks, terminalKeyboard, terminalScrollbarSlider } from "./support/terminal";

// 終わったセッションのターミナルは、最後の画面を薄くして残し、下の1つの知らせ（data-offline-pill）が、何が起きたかと
// 操作を出し続ける。帯とカードには出さない（src/terminal/offlineCover.ts）。

// 開いてから 250ms 未満で終わったシェルは、シェルやプロファイルの設定の誤りとして知らせる
// （src/terminal/sessionStatus.ts の endedRightAwayMs）。打った字は開いてすぐシェルに届くので、使っていたシェルが
// 終わったときの見え方を確かめるには、シェル自身にそれより長く待たせてから終える。
const outlastRightAwayExit = "sleep 0.3; ";

test("a shell that fails stays dimmed under one notice that says so, also when it is shown again", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await terminalKeyboard(page).first().focus();
  await page.keyboard.type(`${outlastRightAwayExit}exit 3\n`);

  const pill = screen.locator("[data-offline-pill]");
  await expect(pill).toContainText("Session ended");
  await expect(pill).toContainText("exited 3");
  await expect(screen.locator("[data-terminal-host]")).toHaveAttribute("data-offline", "");
  // 同じことを帯とカードでは言わない。全文は知らせのツールチップにある。
  await expect(screen.locator("[data-notice-card]")).toHaveCount(0);
  await expect(screen.getByText("The program exited with status 3.")).toHaveCount(0);
  await expect(pill.locator("[title]")).toHaveAttribute("title", "The program exited with status 3.");

  await openSection(page, "Home");
  await openSection(page, "Terminal");
  await expect(pill).toContainText("Session ended");
});

test("the notice of a failed shell closes the session", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await terminalKeyboard(page).first().focus();
  await page.keyboard.type(`${outlastRightAwayExit}exit 3\n`);
  const list = page.getByRole("navigation", { name: "Primary" }).getByRole("list", { name: "Open sessions" });
  const sessionsBefore = await list.getByRole("listitem").count();

  const pill = screen.locator("[data-offline-pill]");
  await expect(pill.getByRole("button", { name: "Reconnect", exact: true })).toHaveCount(0);
  await pill.getByRole("button", { name: "Close", exact: true }).click();
  await expect(list.getByRole("listitem")).toHaveCount(sessionsBefore - 1);
});

test("a clean exit dims the terminal too, and says the session ended without a status", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await terminalKeyboard(page).first().focus();
  await page.keyboard.type(`${outlastRightAwayExit}exit\n`);

  const pill = screen.locator("[data-offline-pill]");
  await expect(pill).toHaveText(/^Session ended\s*Close$/);
  await expect(screen.locator("[data-terminal-host]")).toHaveAttribute("data-offline", "");
});

test("a dimmed terminal still scrolls back, and what is selected in it is copied", async ({ page, context, installation }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await terminalKeyboard(page).first().focus();
  await page.keyboard.type(`seq -f 'dimmed-line-%g' 1 200; ${outlastRightAwayExit}exit 3\n`);
  await expect(screen.locator("[data-offline-pill]")).toContainText("Session ended");
  await expect(screen.locator("[data-terminal-host]")).toHaveAttribute("data-offline", "");

  const rows = drawnRows(page).filter({ visible: true });
  const box = (await rows.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const sliderBefore = (await terminalScrollbarSlider(page).boundingBox())!.y;
  await page.mouse.wheel(0, -2000);
  await expect.poll(async () => (await terminalScrollbarSlider(page).boundingBox())!.y).toBeLessThan(sliderBefore);
  await expect(rows).toContainText("dimmed-line-1");

  await page.mouse.move(box.x + 2, box.y + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 3, { steps: 12 });
  await page.mouse.up();
  await expect(selectionMarks(page).first()).toBeAttached();
  await expect.poll(async () => page.evaluate(() => navigator.clipboard.readText())).toContain("dimmed-line-");
});
