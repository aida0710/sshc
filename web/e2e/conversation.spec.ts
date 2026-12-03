import type { Page } from "@playwright/test";
import { changeDisplayLanguage, expect, openApplication, openLocalShell, test } from "./support/environment";
import { drawnRowCount, terminalKeyboard, waitForTerminalLayout } from "./support/terminal";

// 会話は、エンジンが Claude Code の記録から読むものである。ここでは答えを作りものにし、シェルに Claude Code と
// 同じ報告をさせて、Claude Code を動かさずに画面を確かめる。
const reply = [
  "直しました。",
  "",
  "- フォルダを先に、同じ種類の中では名前順に並べます",
  "- テスト「フォルダはファイルより先に並ぶ」を足し、直す前に失敗することを確かめました",
  "",
  "原因は `compareEntries` が種類を比べる前に名前を比べていることでした。",
].join("\n");

const tool = (name: string, summary: string, more: { detail?: string; detailKind?: "plain" | "diff"; output?: string; state?: "pending" | "finished" | "errored" } = {}) => ({
  name, summary, detail: more.detail ?? "", detailKind: more.detailKind ?? "plain", output: more.output ?? "", state: more.state ?? "finished",
});

const entries = [
  { id: "u1", kind: "prompt", text: "SFTPの一覧の並び順が、フォルダとファイルで混ざるのを直して。テストも足してほしい。" },
  { id: "a1", kind: "reply", text: "並び順を決めている場所を確認します。" },
  { id: "t1", kind: "tool", tool: tool("Grep", "sortEntries", { output: "web/src/sftp/entryOrder.ts" }) },
  { id: "t2", kind: "tool", tool: tool("Read", "web/src/sftp/entryOrder.ts", { output: "export function compareEntries…" }) },
  { id: "a2", kind: "reply", text: "先に失敗するテストを書きます。" },
  { id: "t3", kind: "tool", tool: tool("Bash", "npm test --prefix web -- --run entryOrder", { state: "errored", output: " FAIL  src/sftp/entryOrder.test.ts > フォルダはファイルより先に並ぶ\n Test Files  1 failed (1)" }) },
  { id: "t4", kind: "tool", tool: tool("Edit", "web/src/sftp/entryOrder.ts", { detailKind: "diff", detail: " export function compareEntries(left: Entry, right: Entry): number {\n-  return left.name.localeCompare(right.name);\n+  const byKind = kindRank(left) - kindRank(right);\n+  if (byKind !== 0) return byKind;\n+  return left.name.localeCompare(right.name);\n }" }) },
  { id: "t5", kind: "tool", tool: tool("Bash", "npm test --prefix web -- --run entryOrder", { output: " Test Files  1 passed (1)" }) },
  { id: "a3", kind: "reply", text: reply },
];

const pushCall = { id: "t6", kind: "tool", tool: tool("Bash", "git push origin fix/sftp-sort-order", { state: "pending" }) };
const questionCall = {
  id: "t7", kind: "tool",
  tool: { ...tool("AskUserQuestion", "", { state: "pending" }), question: { text: "ローカルの一覧は、どの画面まで直しますか？", options: ["SFTPのローカル側だけ", "ファイルを選ぶダイアログも", "両方と、アップロードの一覧も"] } },
};

async function answerConversation(page: Page, last: object[]) {
  await page.route("**/api/v1/terminal/sessions/*/conversation*", (route) => route.fulfill({ json: {
    revision: `r${last.length}`, unchanged: false, earlier: false, entries: [...entries, ...last],
    model: "claude-fable-5-2", effort: "medium", permissionMode: "acceptEdits",
  } }));
}

// reportAsClaudeCode は、シェルに Claude Code と同じ報告をさせ、そのあと打たれたものを画面に出させる。
const reportAsClaudeCode = (fields: string) => `PS1=''; clear; printf '\\033]7501;${fields}:app=claude-code\\033\\\\'; cat -v`;

async function runClaudeCodeStandIn(page: Page, fields: string) {
  await openLocalShell(page);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  await page.keyboard.type(reportAsClaudeCode(fields));
  await page.keyboard.press("Enter");
}

async function capture(page: Page, name: string) {
  const directory = process.env.SSHC_VISUAL_DIR;
  if (directory === undefined) return;
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${directory}/${name}.png`, animations: "disabled" });
}

test.use({ viewport: { width: 1440, height: 860 } });

test("a terminal running Claude Code shows its conversation beside the terminal or alone", async ({ page, installation }) => {
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=working");
  const view = page.getByRole("group", { name: "View" });
  await expect(view).toBeVisible();
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await expect(log).toHaveCount(0);

  await view.getByRole("button", { name: "Side by side" }).click();
  await expect(log).toContainText("並び順を決めている場所を確認します。");
  await expect(page.getByRole("region", { name: /^Terminal for / }).locator("[data-terminal-host]")).toBeVisible();
  // Markdown を描く。箇条書きは箇条書きに、コードはコードになる。
  await expect(log.getByRole("listitem")).toHaveCount(2);
  await expect(log.locator("code", { hasText: "compareEntries" })).toBeVisible();
  // PC では、道具の呼び出しは1件ずつの行で、開くと入力と結果が出る。
  await log.getByRole("button", { name: /Edit/ }).click();
  await expect(log).toContainText("const byKind = kindRank(left) - kindRank(right);");
  await expect(page.getByRole("button", { name: "Fable 5.2 · Medium" })).toBeVisible();

  // 入力欄の文は、ターミナルの Claude Code に届く。
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  await field.fill("push the branch too");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText("push the branch too");
  await changeDisplayLanguage(page, "ja");
  await capture(page, "pc-split-working");
  await page.getByRole("group", { name: "表示" }).getByRole("button", { name: "チャット" }).click();
  await capture(page, "pc-conversation-working");
});

test("a permission question is answered from the chat, and nothing else is sent while it waits", async ({ page, installation }) => {
  await answerConversation(page, [pushCall]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=blocked:kind=permission");
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Chat" }).click();
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await expect(log).toContainText("Allow Bash to run?");
  await expect(log).toContainText("git push origin fix/sftp-sort-order");
  // 許可の確認のあいだにターミナルへ送った Enter は「はい」になる。入力欄からは送らない。
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  await field.fill("push the branch too");
  await field.press("Enter");
  await expect(field).toHaveValue("push the branch too");
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();

  await log.getByRole("button", { name: "Allow", exact: true }).click();
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Terminal" }).click();
  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await expect(terminal).toContainText("1");
  await expect(terminal).not.toContainText("push the branch too");
});

test("on a phone the chat takes the place of the key bar, and a question is answered by its options", async ({ page, installation }) => {
  test.setTimeout(90_000);
  await answerConversation(page, [questionCall]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=blocked:kind=question");
  await page.setViewportSize({ width: 412, height: 892 });
  await waitForTerminalLayout(page);
  const rowsInTerminal = await drawnRowCount(page);
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Chat" }).click();
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await expect(log).toContainText("ローカルの一覧は、どの画面まで直しますか？");
  // チャットはキーバーと入力欄の上に重なる。下のターミナルは行数を保ち、Claude Code は描き直さない。
  expect(await drawnRowCount(page)).toBe(rowsInTerminal);
  // 続けて呼んだ道具は1行にまとまり、開くと呼び出しが出る。
  await expect(log.getByRole("button", { name: "Ran 3 tools (1 failed)" })).toBeVisible();
  await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Side by side" })).toHaveCount(0);
  await changeDisplayLanguage(page, "ja");
  await capture(page, "phone-conversation-question");

  // 2番目の選択肢は、下へ1つ移ってから Enter。
  await page.getByRole("log", { name: "Claude Codeとの会話" }).getByRole("button", { name: /ファイルを選ぶダイアログも/ }).click();
  await page.getByRole("group", { name: "表示" }).getByRole("button", { name: "ターミナル" }).click();
  await expect(page.getByRole("region", { name: /のターミナル$/ })).toContainText("^[[B");
});

test("on a phone a command is picked from the ones offered after a slash, and the work is stopped from the chat", async ({ page, installation }) => {
  test.setTimeout(90_000);
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=working");
  await page.setViewportSize({ width: 412, height: 892 });
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Chat" }).click();
  await changeDisplayLanguage(page, "ja");
  await expect(page.getByRole("button", { name: "止める" })).toBeVisible();
  await capture(page, "phone-conversation-working");
  await page.getByRole("textbox", { name: "Claude Codeに送るテキスト" }).fill("/");
  const commands = page.getByRole("listbox", { name: "コマンド" });
  await expect(commands.getByRole("option")).toHaveCount(7);
  await capture(page, "phone-conversation-commands");
  await commands.getByRole("option", { name: /\/compact/ }).click();
  await page.getByRole("group", { name: "表示" }).getByRole("button", { name: "ターミナル" }).click();
  await expect(page.getByRole("region", { name: /のターミナル$/ })).toContainText("/compact");
});
