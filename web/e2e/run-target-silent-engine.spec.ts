import { expect, openApplication, openSection, test } from "./support/environment";
import { chooseEngine, openShellOnR100, serveTwoRemoteMachines, silenceMirage } from "./support/twoRemoteMachines";

// SSH はつながったまま答えない接続先（mirage）を選んだあとでも、答える接続先（r100）の画面がすぐ出ることを確かめる。

// promptAnswerMs は、答える接続先の一覧が出るまでに待つ上限。答えない接続先への要求が終わるのを待っていれば、20秒を
// 超える。
const promptAnswerMs = 4_000;

test("答えない接続先を選んだあとに別の接続先へ戻すと、待たずにセッションの一覧とHomeが出る", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  await openSection(page, "Home");

  const waiting = await silenceMirage(page);
  await chooseEngine(page, "mirage");
  await expect.poll(() => waiting.length).toBeGreaterThanOrEqual(3);
  await chooseEngine(page, "r100");

  const navigation = page.getByRole("navigation", { name: "Primary" });
  await expect(navigation.getByRole("list", { name: "Open sessions" }).getByRole("listitem")).toHaveCount(1, { timeout: promptAnswerMs });
  await openSection(page, "Home");
  await expect(page.getByRole("main").getByRole("button", { name: /^Connect to / }).first()).toBeVisible({ timeout: promptAnswerMs });
});
