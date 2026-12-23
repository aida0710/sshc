import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { saveSettings } from "./support/saveBar";
import { terminalKeyboard } from "./support/terminal";

test("設定で選んだターミナルの名前が、問い合わせの答えとローカルシェルの環境変数で、中のプログラムに伝わる", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "read is POSIX shell syntax");
  // 答え（ESC P > | 名前 ESC \）はターミナルへの入力として届く。read は ST の最後の \ で止まり、残りを ESC を除いて表示する。
  await writeFile(join(installation.home, "identity.sh"), [
    String.raw`printf '\033[>0q'; IFS= read -r -s -t 5 -d '\' reply; reply=${"$"}{reply//$'\033'/}`,
    String.raw`printf 'answered:%s program:%s\n' "${"$"}{reply#P>|}" "$TERM_PROGRAM"`,
    "",
  ].join("\n"));
  await openApplication(page, installation);
  const askInNewShell = async () => {
    await openLocalShell(page);
    const screen = page.getByRole("region", { name: /^Terminal for / });
    await expect(screen).toContainText(/[$#%>]/, { timeout: 20_000 });
    await terminalKeyboard(page).focus();
    await page.keyboard.type("cd ~ && clear && bash identity.sh");
    await page.keyboard.press("Enter");
    return screen;
  };
  await expect(await askInNewShell()).toContainText(/answered:xterm\.js\(.*\) program:sshc/);

  await page.goto(new URL("/settings/terminal", page.url()).href);
  await page.getByRole("tab", { name: "Behaviour" }).click();
  await page.getByRole("combobox", { name: "Name told to programs" }).selectOption({ label: "Ghostty" });
  await saveSettings(page);

  await expect(await askInNewShell()).toContainText(/answered:ghostty [\d.]+ program:ghostty/);
});
