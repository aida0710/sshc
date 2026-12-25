import { join, resolve } from "node:path";
import { expect, type Page } from "@playwright/test";
import { openLocalShell } from "./environment";
import { programStatusCommand, terminalKeyboard } from "./terminal";

// 会話は、エンジンが Claude Code の記録から読むものである。ここでは答えを作りものにし、シェルに Claude Code と同じ
// 報告をさせて、Claude Code を動かさずにチャットを出す。

export type ServedConversation = {
  // entries を替えて revision を進めると、画面は次に読んだときに新しい会話を受け取る。
  replace: (entries: readonly object[]) => void;
};

export const prompt = (id: string, text: string) => ({ id, kind: "prompt", text });
export const reply = (id: string, text: string) => ({ id, kind: "reply", text });

// serveConversation は、どのセッションの会話としても entries を答える。
export async function serveConversation(page: Page, first: readonly object[]): Promise<ServedConversation> {
  let entries = first;
  let revision = 1;
  await page.route("**/api/v1/terminal/sessions/*/conversation*", (route) => route.fulfill({
    json: { revision: `r${revision}`, unchanged: false, entries, queued: [], earlier: false },
  }));
  return { replace: (next) => { entries = next; revision += 1; } };
}

// openShellAsClaudeCode は、ローカルシェルを開いて Claude Code の statuses（state=idle など）を順に報告させる。
export async function openShellAsClaudeCode(page: Page, ...statuses: string[]): Promise<void> {
  await openLocalShell(page);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/, { timeout: 20_000 });
  await reportAsClaudeCode(page, ...statuses);
}

// reportAsClaudeCode は、開いているシェルに Claude Code の statuses を順に報告させる。id を付けた status
// （state=working:id=b1）は、Claude Code がバックグラウンドで動かしたコマンドやエージェントの記録になる。
export async function reportAsClaudeCode(page: Page, ...statuses: string[]): Promise<void> {
  await terminalKeyboard(page).focus();
  const reports = statuses.map((status) => programStatusCommand(`${status}:app=claude-code`)).join("; ");
  await page.keyboard.type(`PS1=''; clear; ${reports}; cat -v`);
  await page.keyboard.press("Enter");
}

const turnScreens = resolve(process.cwd(), "src", "conversation", "testdata", "claude_code_turn");
const questionScreens = resolve(process.cwd(), "..", "internal", "terminal", "testdata", "claude_code_prompts", "question");

// drawTurnScreen は、本物の Claude Code の作業中の画面の見本（claude_code_turn の中のファイル）を、ターミナルに描く。
// openShellAsClaudeCode のあとに、ターミナルが見えているうちに呼ぶ。
export async function drawTurnScreen(page: Page, recorded: string): Promise<void> {
  await drawFile(page, join(turnScreens, recorded));
}

// drawQuestionScreen は、drawTurnScreen と同じことを、問いを出している画面の見本でする。
export async function drawQuestionScreen(page: Page, recorded: string): Promise<void> {
  await drawFile(page, join(questionScreens, recorded));
}

async function drawFile(page: Page, file: string): Promise<void> {
  await terminalKeyboard(page).focus();
  await page.keyboard.press("Control+C");
  await page.keyboard.type(`clear; cat '${file}'; cat -v`);
  await page.keyboard.press("Enter");
}

// showChatAlone は、チャットだけの表示にする。
export async function showChatAlone(page: Page): Promise<void> {
  const view = page.getByRole("button", { name: /^Switch view/ });
  await expect(view).toBeVisible();
  const chatAlone = page.locator('[aria-label^="Switch view (now: Chat,"]');
  // PC の切り替えは、ターミナル・横並び・チャットの3つを順に回る。
  for (let pressed = 0; pressed < 2 && await chatAlone.count() === 0; pressed += 1) await view.click();
  await expect(chatAlone).toBeVisible();
}
