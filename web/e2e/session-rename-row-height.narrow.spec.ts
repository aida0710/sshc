import { openApplication, openLocalShell, test } from "./support/environment";
import { expectRenameKeepsRowShape } from "./support/sessionRename";

test("スマホで名前の欄を開いても、セッションの行の高さは変わらず、接続先の行も見えたままになる", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await openLocalShell(page);
  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await expectRenameKeepsRowShape(page, async (row) => {
    await row.getByRole("button", { name: /^Actions for / }).click();
    await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  });
});
