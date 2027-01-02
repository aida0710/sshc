import { stat } from "node:fs/promises";
import { join } from "node:path";
import { expect, openApplication, test } from "./support/environment";
import { serveEngineFromThisMachine } from "./support/remoteEngine";
import { terminalKeyboard } from "./support/terminal";
import { expectShownEngine, openShellOnR100 } from "./support/twoRemoteMachines";

// ほかのタブで接続先の名前を変えたとき、そのリモートセッションを出しているタブで、打っている途中の文字もターミナルも
// 失われないことを確かめる。
test("出しているリモートセッションの接続名が変わっても、ターミナルは作り直されず、打っていた行の続きを打てる", async ({ page, installation }) => {
  let engine: { alias: string; connected: boolean; formerAliases?: string[] } = { alias: "r100", connected: true };
  for (const alias of ["r100", "mirage"]) await serveEngineFromThisMachine(page, { alias });
  await page.route("**/api/v1/engines", (route) => route.fulfill({ json: { engines: [engine] } }));
  await openApplication(page, installation);
  await openShellOnR100(page);
  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await terminalKeyboard(page).focus();
  await page.keyboard.type("echo first-half");
  await terminal.evaluate((element) => { element.dataset.openedBeforeRename = "true"; });
  let reopenedStreams = 0;
  page.on("websocket", () => { reopenedStreams += 1; });

  engine = { alias: "mirage", connected: true, formerAliases: ["r100"] };
  await expectShownEngine(page, "mirage");
  await expect(page.locator("[data-remote-session-frame]")).toContainText("mirage");
  await page.keyboard.type("-second-half > typed.txt");
  await page.keyboard.press("Enter");

  await expect.poll(() => stat(join(installation.home, "typed.txt")).then((file) => file.size, () => 0)).toBe("first-half-second-half\n".length);
  await expect(terminal).toHaveAttribute("data-opened-before-rename", "true");
  expect(reopenedStreams).toBe(0);

  await page.reload();
  await expectShownEngine(page, "mirage");
  await expect(terminal).toContainText("first-half-second-half");
});
