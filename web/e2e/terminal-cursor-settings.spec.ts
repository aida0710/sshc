import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { standardPresetMetadata } from "./support/settings";
import { CURSOR_BLINKING, drawnCursor, terminalKeyboard } from "./support/terminal";

// この一式は DOM のレンダラーで描くので、カーソルの形は、カーソルのセルのクラスで分かる。

test("設定が無ければ、ブロックのカーソルで描く", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await expect(screen).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();

  await expect(drawnCursor(page, "block")).toHaveCount(1);
});

test("プリセットがバーのカーソルを選んでいれば、開いたターミナルをバーのカーソルで描く", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { appearance: { cursorStyle: "bar", cursorWidth: 3, cursorBlink: false } } }));
  await openApplication(page, installation);
  await openLocalShell(page);
  const screen = page.getByRole("region", { name: /^Terminal for / });
  await expect(screen).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();

  const cursor = drawnCursor(page, "bar");
  await expect(cursor).toHaveCount(1);
  await expect(cursor).not.toHaveClass(CURSOR_BLINKING);
  await expect(drawnCursor(page, "block")).toHaveCount(0);
});
