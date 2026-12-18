import { openApplication, openLocalShell, openSection, test } from "./support/environment";
import { expectRenameKeepsRowShape } from "./support/sessionRename";

test("PCで名前の欄を開いても、セッションの行の高さは変わらず、接続先の行も見えたままになる", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);
  await expectRenameKeepsRowShape(page, (row) => row.locator(":scope > div > button[aria-describedby]").dblclick());
});
