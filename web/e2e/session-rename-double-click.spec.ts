import { expect, openApplication, openLocalShell, openSection, test } from "./support/environment";

// 1回目のクリックはセッションを選び、ターミナルへフォーカスを移す。それに負けずに、ダブルクリックで開いた名前の欄に
// 打てることを、選んでいない行と選んでいる行の両方で確かめる。
for (const row of [{ name: "a session that is not selected", index: 0 }, { name: "the selected session", index: 1 }]) {
  test(`renames ${row.name} by double-clicking its row`, async ({ page, installation }) => {
    await openApplication(page, installation);
    await openSection(page, "Terminal");
    await openLocalShell(page);
    await openLocalShell(page);
    const navigation = page.getByRole("navigation", { name: "Primary" });
    const sessions = navigation.getByRole("list", { name: "Open sessions" }).locator(":scope > li > div > button[aria-describedby]");
    await expect(sessions).toHaveCount(2);
    await expect(sessions.nth(1)).toHaveAttribute("aria-current", "true");

    await sessions.nth(row.index).dblclick();
    const input = navigation.getByRole("textbox", { name: /^New name for / });
    await expect(input).toBeFocused();
    await input.fill("mirage");
    await input.press("Enter");

    await expect(input).toHaveCount(0);
    await expect(navigation.getByRole("button", { name: "mirage", exact: true })).toHaveAttribute("aria-current", "true");
  });
}
