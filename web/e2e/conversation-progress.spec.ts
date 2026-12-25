import type { Page } from "@playwright/test";
import { drawQuestionScreen, drawTurnScreen, openShellAsClaudeCode, prompt, reply, serveConversation, showChatAlone } from "./support/claudeCodeConversation";
import { expect, openApplication, test } from "./support/environment";

test.use({ viewport: { width: 1280, height: 800 } });

const conversationLog = (page: Page) => page.getByRole("log", { name: "Conversation with Claude Code" });

// showChatWhile は、Claude Code の画面の見本 recorded をターミナルに描いてから、チャットだけの表示にする。途中で横並びの
// 表示を通り、ターミナルが狭くなる。見本は描き直されないので、そこでも折り返さない40桁のものを使う。
async function showChatWhile(page: Page, recorded: string) {
  await openShellAsClaudeCode(page, "state=working");
  await drawTurnScreen(page, recorded);
  await showChatAlone(page);
}

test("while Claude Code retries the API, the chat says which attempt it is on, in how many seconds and why", async ({ page, installation }) => {
  await serveConversation(page, [prompt("u1", "並び順を直して")]);
  await openApplication(page, installation);
  await showChatWhile(page, "retrying/retrying-after-rate-limit-2.1.357-40x24.ansi");
  const log = conversationLog(page);
  await expect(log).toContainText("API error, retrying");
  await expect(log).toContainText("4/10 in 4s");
  await expect(log).toContainText("Rate limited");
  await expect(log.getByText("Working", { exact: true })).toHaveCount(0);
});

test("while Claude Code writes a reply, the chat counts the time and shows the last lines, and drops them once the reply is on record", async ({ page, installation }) => {
  const asked = prompt("u1", "並び順の決め方を説明して");
  const served = await serveConversation(page, [asked]);
  await openApplication(page, installation);
  await showChatWhile(page, "replying/writing-short-reply-2.1.357-40x24.ansi");
  const log = conversationLog(page);
  await expect(log.getByText("Working", { exact: true })).toBeVisible();
  await expect(log).toContainText(/Working\s*\d+:\d\d/);
  const writing = log.getByText("This is the last whole line so far");
  await expect(writing).toBeInViewport();
  await expect(log).toContainText("Files follow by name");
  // 画面に収まる最後の数行だけを出す。始まりの見出しは出さない。
  await expect(log.getByText("How it works")).toHaveCount(0);

  served.replace([asked, { id: "a1", kind: "reply", text: "This is the last whole line so far" }]);
  await expect(writing).toHaveCount(1);
  await expect(log).not.toContainText("Files follow by name");
});

test("while Claude Code runs a tool, the chat only says that it is working and for how long", async ({ page, installation }) => {
  await serveConversation(page, [prompt("u1", "少し待って")]);
  await openApplication(page, installation);
  await showChatWhile(page, "neither/running-a-tool-2.1.357-40x24.ansi");
  const log = conversationLog(page);
  await expect(log).toContainText(/Working\s*\d+:\d\d/);
  await expect(log).not.toContainText("sleep 20");
});

test("once Claude Code has replied and only waits for a background command, the chat stops saying it is working and offers no stop button", async ({ page, installation }) => {
  await serveConversation(page, [prompt("u1", "少し待って"), reply("a1", "Done.")]);
  await openApplication(page, installation);
  await showChatWhile(page, "background/waiting-for-background-shell-2.1.358-40x24.ansi");
  const log = conversationLog(page);
  await expect(log.getByText("Running in the background")).toBeVisible();
  await expect(log.getByText("Working", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
});

test("after Claude Code is stopped, a background command that still reports working does not keep the chat working", async ({ page, installation }) => {
  await serveConversation(page, [prompt("u1", "少し待って")]);
  await openApplication(page, installation);
  await openShellAsClaudeCode(page, "state=working:id=b1", "state=idle");
  await showChatAlone(page);
  const log = conversationLog(page);
  await expect(log.getByText("Running in the background")).toBeVisible();
  await expect(log.getByText("Working", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
});

test("after the stop button is pressed, the chat says it is stopping, and points to the terminal when nothing stops", async ({ page, installation }) => {
  await serveConversation(page, [prompt("u1", "少し待って")]);
  await openApplication(page, installation);
  // このシェルは Esc を受け取っても、作業中と報告したまま変わらない。
  await openShellAsClaudeCode(page, "state=working");
  await showChatAlone(page);
  await page.getByRole("button", { name: "Stop", exact: true }).click();

  const log = conversationLog(page);
  await expect(log.getByText("Stopping", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stopping", exact: true })).toBeDisabled();

  await expect(page.getByText("Could not confirm that the work stopped. Check the terminal.")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
  await expect(log.getByText("Working", { exact: true })).toBeVisible();
});

test("a question Claude Code has not written to its record yet can still be answered in the chat", async ({ page, installation }) => {
  await serveConversation(page, [prompt("u1", "好きな色を聞いて")]);
  await openApplication(page, installation);
  await openShellAsClaudeCode(page, `state=blocked:kind=question:msg=${Buffer.from("answer: Which color do you like? (Red · Blue)").toString("base64")}`);
  await drawQuestionScreen(page, "ask-2.1.357-40x24.txt");
  await showChatAlone(page);

  const log = conversationLog(page);
  await expect(log.getByText("Which color do you like?", { exact: true })).toBeVisible();
  await expect(log.getByRole("button", { name: /Blue/ })).toContainText("About blue");
  await expect(log.getByRole("button", { name: /Type something else/ })).toHaveCount(0);
  await expect(page.getByPlaceholder("Write another answer and send")).toBeVisible();
});

test("several questions Claude Code has not written to its record yet are answered one at a time, as the terminal shows them", async ({ page, installation }) => {
  await serveConversation(page, [prompt("u1", "2つ聞いて")]);
  await openApplication(page, installation);
  await openShellAsClaudeCode(page, `state=blocked:kind=question:msg=${Buffer.from("answer: Which color do you like? (Red · Blue)").toString("base64")}`);
  await drawQuestionScreen(page, "several-questions-choices-2.1.357-40x24.txt");
  await showChatAlone(page);

  const log = conversationLog(page);
  await expect(log.getByText("Which sizes do you need?", { exact: true })).toBeVisible();
  await expect(log.getByText(/2 questions in all/)).toBeVisible();
  await expect(log.getByRole("checkbox", { name: /Small/ })).toBeChecked();
  await expect(log.getByRole("checkbox", { name: /Large/ })).not.toBeChecked();
  await expect(log.getByRole("button", { name: "Next", exact: true })).toBeEnabled();
});
