import { openShellAsClaudeCode, prompt, reply, serveConversation, showChatAlone } from "./support/claudeCodeConversation";
import { expect, openApplication, test } from "./support/environment";

test.use({ viewport: { width: 1280, height: 800 } });

test("where the work was stopped, the chat says so in place of Claude Code's own mark", async ({ page, installation }) => {
  await serveConversation(page, [
    prompt("u1", "並び順を直して"), reply("a1", "並び順を決めている場所を確認します。"),
    prompt("u2", "[Request interrupted by user]"), prompt("u3", "テストから書いて"),
  ]);
  await openApplication(page, installation);
  await openShellAsClaudeCode(page, "state=idle");
  await showChatAlone(page);

  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  const stopped = log.getByText("You stopped the work.");
  await expect(stopped).toBeVisible();
  await expect(log).not.toContainText("Request interrupted");
  // 止めた所は、止める前の返事と、そのあとの発言のあいだに出る。
  const top = async (text: string) => (await log.getByText(text).boundingBox())!.y;
  expect(await top("You stopped the work.")).toBeGreaterThan(await top("並び順を決めている場所を確認します。"));
  expect(await top("You stopped the work.")).toBeLessThan(await top("テストから書いて"));
});
