import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Page } from "@playwright/test";
import { changeDisplayLanguage, expect, openApplication, openLocalShell, test } from "./support/environment";
import { saveSettings } from "./support/saveBar";
import { standardPresetMetadata } from "./support/settings";
import { drawnRowCount, programStatusCommand, terminalKeyboard, terminalScreen, waitForTerminalLayout } from "./support/terminal";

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

const tool = (name: string, summary: string, more: { fileChange?: { path: string; lines: { added: number; removed: number } }; detail?: string; detailKind?: "plain" | "diff"; output?: string; state?: "pending" | "finished" | "errored" } = {}) => ({
  name, summary, detail: more.detail ?? "", detailKind: more.detailKind ?? "plain", output: more.output ?? "", state: more.state ?? "finished",
  ...(more.fileChange === undefined ? {} : { fileChange: more.fileChange }),
});

const entries = [
  { id: "u1", kind: "prompt", text: "SFTPの一覧の並び順が、フォルダとファイルで混ざるのを直して。テストも足してほしい。" },
  { id: "a1", kind: "reply", text: "並び順を決めている場所を確認します。" },
  { id: "t1", kind: "tool", tool: tool("Grep", "sortEntries", { output: "web/src/sftp/entryOrder.ts" }) },
  { id: "t2", kind: "tool", tool: tool("Read", "web/src/sftp/entryOrder.ts", { output: "export function compareEntries…" }) },
  { id: "a2", kind: "reply", text: "先に失敗するテストを書きます。" },
  { id: "t3", kind: "tool", tool: tool("Bash", "npm test --prefix web -- --run entryOrder", { state: "errored", output: " FAIL  src/sftp/entryOrder.test.ts > フォルダはファイルより先に並ぶ\n Test Files  1 failed (1)" }) },
  { id: "t4", kind: "tool", tool: tool("Edit", "web/src/sftp/entryOrder.ts", { fileChange: { path: "web/src/sftp/entryOrder.ts", lines: { added: 3, removed: 1 } }, detailKind: "diff", detail: " export function compareEntries(left: Entry, right: Entry): number {\n-  return left.name.localeCompare(right.name);\n+  const byKind = kindRank(left) - kindRank(right);\n+  if (byKind !== 0) return byKind;\n+  return left.name.localeCompare(right.name);\n }" }) },
  { id: "t5", kind: "tool", tool: tool("Bash", "npm test --prefix web -- --run entryOrder", { output: " Test Files  1 passed (1)" }) },
  { id: "a3", kind: "reply", text: reply },
];

const pushCall = { id: "t6", kind: "tool", tool: tool("Bash", "git push origin fix/sftp-sort-order", { state: "pending" }) };
// colorQuestion と sizesQuestion は、本物の Claude Code の問いの画面の見本（claude_code_prompts/question）と同じ問いである。
const colorQuestion = { text: "Which color do you like?", options: ["Red", "Blue"], multiSelect: false };
const sizesQuestion = { text: "Which sizes do you need?", options: ["Small", "Large"], multiSelect: true };
const questionCallOf = (...questions: object[]) => ({ id: "t7", kind: "tool", tool: { ...tool("AskUserQuestion", "", { state: "pending" }), questions } });

const severalQuestionsCall = {
  id: "t8", kind: "tool",
  tool: { ...tool("AskUserQuestion", "", { state: "pending" }), questions: [
    { text: "ローカルの一覧は、どの画面まで直しますか？", options: ["SFTPのローカル側だけ", "ファイルを選ぶダイアログも"], multiSelect: false },
    { text: "どの検査を流しますか？", options: ["単体テスト", "e2e", "lint"], multiSelect: true },
  ] },
};

// answerConversation は、会話の答えを作りものにする。earlier を渡すと、記録にそれより前の部分があることにし、
// 画面が読み足すと earlier の項目を答える。
// phoneScreen は、スマホの画面の大きさである。phoneScreenWithKeyboard は、キーボードが下を取っているあいだに
// アプリが使える大きさである。
const phoneScreen = { width: 412, height: 892 };
const phoneScreenWithKeyboard = { width: 412, height: 520 };

async function answerConversation(page: Page, last: object[], more: { queued?: string[]; earlier?: object[] } = {}) {
  await page.route("**/api/v1/terminal/sessions/*/conversation*", (route) => {
    const before = new URL(route.request().url()).searchParams.get("before");
    if (before !== null) return route.fulfill({ json: { revision: "r", unchanged: false, earlier: false, entries: more.earlier ?? [], queued: [] } });
    return route.fulfill({ json: {
      revision: `r${last.length}`, unchanged: false, entries: [...entries, ...last], queued: more.queued ?? [],
      ...(more.earlier === undefined ? { earlier: false } : { earlier: true, cursor: "4096" }),
    } });
  });
}

// ShownScreen は、報告のあとに画面へ出すものである。文字列は、printf の書式として打つ。recorded は、本物の
// Claude Code の画面の見本（internal/terminal/testdata/claude_code_prompts の中のファイル）である。
type ShownScreen = string | { recorded: string };

const recordedScreens = resolve(process.cwd(), "..", "internal", "terminal", "testdata", "claude_code_prompts");

function showCommand(shows: ShownScreen): string {
  if (typeof shows !== "string") return `cat '${join(recordedScreens, shows.recorded)}'; `;
  return shows === "" ? "" : `printf '${shows}\\n'; `;
}

// reportAsClaudeCode は、シェルに Claude Code と同じ報告をさせ、そのあと打たれたものを画面に出させる。
const reportAsClaudeCode = (fields: string, shows: ShownScreen) =>
  `PS1=''; clear; printf '\\033]7501;${fields}:app=claude-code\\033\\\\'; ${showCommand(shows)}cat -v`;

async function runClaudeCodeStandIn(page: Page, fields: string, shows: ShownScreen = "") {
  await runInLocalShell(page, reportAsClaudeCode(fields, shows));
}

async function runInLocalShell(page: Page, command: string) {
  await openLocalShell(page);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
}

// runColorQuestionStandIn は、シェルに、colorQuestion を出した Claude Code の代わりをさせる。矢印のキー（3バイト）を1つ
// 受け取ると、❯ を Blue へ移した画面を描き、Enter を受け取ると、問いを閉じて、受け取った矢印を「answered:」の後ろに出す。
async function runColorQuestionStandIn(page: Page, home: string) {
  const onRed = join(recordedScreens, "question", "ask-2.1.357-40x24.txt");
  const onBlue = join(home, "color-question-on-blue.txt");
  await writeFile(onBlue, (await readFile(onRed, "utf8")).replace("❯ 1. Red", "  1. Red").replace("  2. Blue", "❯ 2. Blue"));
  const readArrow = "stty -icanon -echo min 3; arrow=$(dd bs=3 count=1 2>/dev/null | cat -v); stty min 1";
  await runInLocalShell(page, `PS1=''; clear; ${programStatusCommand("state=blocked:kind=question:app=claude-code")}; cat '${onRed}'; ${readArrow}; clear; cat '${onBlue}'; read go; clear; echo "answered:$arrow"; cat -v`);
}

// permissionPromptWithoutOptions は、選択肢が画面に収まっていない許可の確認である。チャットは、選択肢を読めないので、
// ［許可］［拒否］で答えてもらう。
const permissionPromptWithoutOptions = " Bash command";

// openChatSettings は、Settings → Terminal の、Claude Code のチャットの設定のタブを開く。
async function openChatSettings(page: Page) {
  await page.goto(new URL("/settings/terminal", page.url()).toString());
  await page.getByRole("tab", { name: "Claude Code chat", exact: true }).click();
}

// showView は、切り替えのボタンを、name の形になるまで押す。
async function showView(page: Page, name: "Terminal" | "Side by side" | "Chat") {
  const view = page.getByRole("button", { name: /^Switch view/ });
  for (let pressed = 0; pressed < 3; pressed += 1) {
    if ((await view.getAttribute("aria-label"))?.includes(`now: ${name},`)) return;
    await view.click();
  }
  await expect(view).toHaveAccessibleName(new RegExp(`now: ${name},`));
}

// conversationPlaces は、会話の区画・最後の発言・入力欄の位置を測る。lastBelowBoxTop は、最後の発言の下の端が
// 入力欄の上の端よりどれだけ下にあるか（0 以下なら、最後の発言は入力欄の上に全部見えている）。leftToScroll は、
// 終わりまでに残っているスクロールの長さである。
function conversationPlaces(page: Page) {
  return page.evaluate(() => {
    const scroller = document.querySelector('[role="log"]')!.parentElement!;
    const last = document.querySelector('[role="log"]')!.lastElementChild!;
    const box = document.querySelector('textarea[aria-label="Text to send to Claude Code"]')!.closest(".rounded-composer")!;
    const boxTop = box.getBoundingClientRect().top;
    return {
      scrollerBottom: scroller.getBoundingClientRect().bottom,
      boxTop,
      lastBelowBoxTop: Math.round(last.getBoundingClientRect().bottom - boxTop),
      scrollTop: scroller.scrollTop,
      leftToScroll: Math.round(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight),
    };
  });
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
  // 切り替えは、見出しの幅をセッションの名前に残すため、ボタン1つである。押すたびに次の形へ進む。
  const view = page.getByRole("button", { name: /^Switch view/ });
  await expect(view).toHaveAccessibleName("Switch view (now: Terminal, next: Side by side)");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await expect(log).toHaveCount(0);
  // ターミナルだけの表示では、作業中をヘッダーの下の光が知らせる。Claude Code は進み具合（OSC 9;4）を送らない。
  const headerLight = page.getByRole("progressbar", { name: "Program progress", exact: true });
  await expect(headerLight).toBeVisible();

  await view.click();
  await expect(view).toHaveAccessibleName("Switch view (now: Side by side, next: Chat)");
  await expect(log).toContainText("並び順を決めている場所を確認します。");
  // チャットが見えているあいだは、会話の終わりの「作業中」の表示が知らせるので、ヘッダーの光は出さない。
  await expect(log.getByText("Working", { exact: true })).toBeVisible();
  await expect(headerLight).toHaveCount(0);
  await expect(page.getByRole("region", { name: /^Terminal for / }).locator("[data-terminal-host]")).toBeVisible();
  // Markdown を描く。箇条書きは箇条書きに、コードはコードになる。
  await expect(log.getByRole("listitem")).toHaveCount(2);
  await expect(log.locator("code", { hasText: "compareEntries" })).toBeVisible();
  // PC では、書き換えたファイルと失敗だけを1件ずつ残し、調べただけの呼び出しは1行にまとめる。行を開くと入力と結果が出る。
  await expect(log.getByRole("button", { name: /^Ran 2 tools Grep, Read/ })).toBeVisible();
  await expect(log.getByRole("button", { name: /^Bash .*Failed/ })).toBeVisible();
  const edit = log.getByRole("button", { name: /^Edit .*3 added, 1 removed/ });
  await edit.click();
  await expect(log).toContainText("const byKind = kindRank(left) - kindRank(right);");

  // 入力欄の文は、ターミナルの Claude Code に届く。
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  await field.fill("push the branch too");
  // 入力欄には、フォーカスの枠を出さない。
  await expect(field).toBeFocused();
  await expect(field).toHaveCSS("outline-style", "none");
  // PC では、Shift+Enter は改行し、Enter が送る。
  await field.press("Shift+Enter");
  await expect(field).toHaveValue("push the branch too\n");
  await field.press("Backspace");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText("push the branch too");
  await changeDisplayLanguage(page, "ja");
  await capture(page, "pc-split-working");
  await page.getByRole("button", { name: /^表示を切り替える/ }).click();
  await expect(page.getByRole("button", { name: "表示を切り替える（今: チャット、次: ターミナル）" })).toBeVisible();
  await capture(page, "pc-conversation-working");
});

test("while Claude Code works, its marks add nothing to scroll in the chat at any point of their turn", async ({ page, installation }) => {
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=working");
  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await expect(log.locator("li").first()).toBeVisible();
  await expect(log.locator("..").locator(".sshc-working-mark")).toBeVisible();

  // 印の形のコマは横に長く並び、印と一緒に回る。会話の区画がそれをスクロールの長さに数えると、終わりまで送った
  // ときに、会話が画面の外へ出て何も見えなくなる。1周を等分した時点で止めて、どの向きでも数えないことを確かめる。
  const scrollableBeyondText = await log.evaluate((element) => {
    const scroller = element.parentElement!;
    const marks = [...document.querySelectorAll(".sshc-working-mark")];
    const turning = marks.flatMap((mark) => mark.getAnimations({ subtree: true }));
    // sshc-working-mark-turn の1周の時間。
    const turnMs = 3000;
    const stops = 24;
    const measured = Array.from({ length: stops }, (_, stop) => {
      for (const animation of turning) {
        animation.pause();
        animation.currentTime = (turnMs * stop) / stops;
      }
      return { width: scroller.scrollWidth - scroller.clientWidth, height: scroller.scrollHeight };
    });
    for (const mark of marks) (mark as HTMLElement).style.display = "none";
    const heightWithoutMarks = scroller.scrollHeight;
    return { width: Math.max(...measured.map(({ width }) => width)), height: Math.max(...measured.map(({ height }) => height)) - heightWithoutMarks };
  });
  expect(scrollableBeyondText).toEqual({ width: 0, height: 0 });
});

test("while Claude Code works, its marks and the light on the working row move by transform and opacity alone", async ({ page, installation }) => {
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=working");
  await page.getByRole("button", { name: /^Switch view/ }).click();
  await expect(page.getByRole("log", { name: "Conversation with Claude Code" })).toContainText("並び順を決めている場所を確認します。");

  // 作業中の印と光は、プログラムが動いているあいだ出し続ける。transform と opacity だけの動きは合成で進むが、
  // ほかのプロパティ（角丸、線の位置など）を動かすと、そのあいだずっとメインスレッドで描き直すことになる。
  const moving = () => page.evaluate(() => {
    const timingNames = new Set(["offset", "computedOffset", "easing", "composite"]);
    const lasting = document.getAnimations()
      .map((animation) => animation.effect)
      .filter((effect): effect is KeyframeEffect => effect instanceof KeyframeEffect)
      .filter((effect) => effect.getComputedTiming().iterations === Infinity)
      .filter((effect) => effect.target?.closest(".sshc-working-mark, .sshc-edge-glow, .sshc-progress-line") != null);
    const names = lasting.flatMap((effect) => effect.getKeyframes().flatMap((keyframe) => Object.keys(keyframe)));
    return [...new Set(names.filter((name) => !timingNames.has(name)))].sort();
  });
  // 一覧の印と、「作業中」の表示の印と光が動いている。
  await expect.poll(moving).toEqual(["transform"]);
});

test("a permission question is answered from the chat, and nothing else is sent while it waits", async ({ page, installation }) => {
  await answerConversation(page, [pushCall]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=blocked:kind=permission", permissionPromptWithoutOptions);
  await showView(page, "Chat");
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
  await showView(page, "Terminal");
  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await expect(terminal).toContainText("1");
  await expect(terminal).not.toContainText("push the branch too");
});

// claudeCodeInputBox は、Claude Code が画面の下に出す入力欄（横いっぱいの線2本に挟まれた行）である。typed は欄に打った
// 文。線（─）と印（❯）は、シェルへ打つ文字を ASCII に保つため、printf の8進数で書く。線の長さは、スマホの幅の
// ターミナルにも1行で収まる 40 にする。
const claudeCodeInputBox = (typed: string) => {
  const rule = "\\342\\224\\200".repeat(40);
  return `${rule}\\n\\342\\235\\257 ${typed}\\n${rule}`;
};

test("text typed but not sent in the terminal's Claude Code keeps the chat from sending, and says why", async ({ page, installation }) => {
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle", claudeCodeInputBox("half typed"));
  await showView(page, "Chat");
  // チャットの文は貼り付けと Enter で送るので、送ると打ちかけの文の後ろにつながる。送らずに、入力欄の文を残す。
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  await field.fill("push the branch too");
  await field.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "Claude Code's input in the terminal has unsent text." })).toBeVisible();
  await expect(field).toHaveValue("push the branch too");
  await changeDisplayLanguage(page, "ja");
  await page.getByRole("textbox", { name: "Claude Codeに送信するテキスト" }).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "未送信のテキストがあります" })).toBeVisible();
  await capture(page, "pc-conversation-terminal-draft");
  await page.setViewportSize(phoneScreen);
  await page.getByRole("textbox", { name: "Claude Codeに送信するテキスト" }).press("Enter");
  await expect(page.getByRole("status").filter({ hasText: "未送信のテキストがあります" })).toBeVisible();
  await capture(page, "phone-conversation-terminal-draft");
  // スマホのターミナルの入力欄はチャットと同じ文を持つので、ターミナルの画面だけを見る。
  await page.getByRole("button", { name: /^表示を切り替える/ }).click();
  const shown = page.getByRole("region", { name: /のターミナル$/ }).locator("[data-terminal-host]");
  await expect(shown).toContainText("half typed");
  await expect(shown).not.toContainText("push the branch too");
});

// 名前が一覧にあるコマンド（/model）と、無いコマンド（/rewind）の両方を確かめる。
for (const command of ["/model", "/rewind"]) {
  test(`typing ${command} in the chat shows the terminal, where its menu opens`, async ({ page, installation }) => {
    await answerConversation(page, []);
    await openApplication(page, installation);
    await openLocalShell(page);
    await expect(terminalScreen(page)).toContainText(/[$#%>]/, { timeout: 20_000 });
    await terminalKeyboard(page).focus();
    const menu = showCommand({ recorded: "none/menu-rewind-2.1.357-80x24.txt" });
    await page.keyboard.type(`PS1=''; clear; ${programStatusCommand("state=idle:app=claude-code")}; ${showCommand(claudeCodeInputBox(""))}read command; clear; ${menu}cat -v`);
    await page.keyboard.press("Enter");
    await showView(page, "Chat");
    const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
    await field.fill(command);
    await field.press("Control+Enter");
    // メニューはチャットに描けない。チャットのままだと、次に送った文をメニューが受け取る。
    await expect(page.getByRole("button", { name: /now: Terminal/ })).toBeVisible();
    await expect(terminalKeyboard(page)).toBeFocused();
  });
}

const fetchCall = { id: "t9", kind: "tool", tool: tool("WebFetch", "https://example.com/", { detail: "prompt: summarize", state: "pending" }) };

// fetchPermissionPrompt は、Claude Code が URL を読む許可を求めるときの、選択肢までの画面である。選んでいる印の「❯」は、
// シェルへ打つ文字を ASCII に保つため、printf の8進数（UTF-8 の E2 9D AF）で書く。printf の書式は ' で囲むので、
// 文の中の ' は '\'' にする。
const fetchPermissionPrompt = [
  " Do you want to allow Claude to fetch this content?",
  " \\342\\235\\257 1. Yes",
  "   2. Yes, and don't ask again for example.com",
  "   3. No, and tell Claude what to do differently (esc)",
].join("\\n").replaceAll("'", "'\\''");

test("a permission prompt is answered with the options Claude Code shows in the terminal", async ({ page, installation }) => {
  await answerConversation(page, [fetchCall]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=blocked:kind=permission", fetchPermissionPrompt);
  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await expect(log).toContainText("Allow WebFetch to run?");
  await changeDisplayLanguage(page, "ja");
  const chat = page.getByRole("log", { name: "Claude Codeとの会話" });
  await expect(chat).toContainText("WebFetchの実行を許可しますか？");
  // 選択肢は、ターミナルの画面のとおりに出る。［許可］［拒否］の代わりに、選んだ番号のキーを送る。
  await expect(chat.getByRole("button", { name: /^(Yes|No)\b/ })).toHaveText(["1Yes", "2Yes, and don't ask again for example.com", "3No, and tell Claude what to do differently (esc)"]);
  await expect(chat.getByRole("button", { name: "許可", exact: true })).toHaveCount(0);
  // 撮る前に会話の終わりまで送る。
  await chat.hover();
  await page.mouse.wheel(0, 2000);
  await capture(page, "pc-conversation-permission-options");
  await page.setViewportSize(phoneScreen);
  await capture(page, "phone-conversation-permission-options");
  // Claude Code は大きさが変わると確認を描き直すが、代わりのシェルは描き直さず、選択肢の行がターミナルの折り返しで
  // 崩れたままになる。カードは画面の選択肢がカードと違うと番号を送らないので、元の大きさに戻してから選ぶ。
  await page.setViewportSize({ width: 1440, height: 860 });
  await chat.getByRole("button", { name: /don't ask again for example\.com/ }).click();
  await page.getByRole("button", { name: /^表示を切り替える/ }).click();
  // 打ったキーは、画面の最後の行（選択肢の下）に出る。
  await expect(page.getByRole("region", { name: /のターミナル$/ }).locator("[data-terminal-host]")).toContainText("(esc)2");
});

test("a permission card shows no answer to press until its options are read, so no answer takes the place of another", async ({ page, installation }) => {
  await answerConversation(page, [pushCall]);
  await openApplication(page, installation);
  await openLocalShell(page);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  // Claude Code は、許可を待つ報告を、確認を描く前に送る。
  const report = programStatusCommand("state=blocked:kind=permission:app=claude-code");
  await page.keyboard.type(`PS1=''; clear; printf ' Bash command\\n'; ${report}; read go; ${showCommand({ recorded: "permission/bash-2.1.357-80x24.txt" })}cat -v`);
  await page.keyboard.press("Enter");
  await showView(page, "Side by side");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await expect(log).toContainText("Allow Bash to run?");
  const answers = log.getByRole("button", { name: /^(Allow|Deny|Yes|No)\b/ });
  await expect(answers).toHaveCount(0);
  await terminalKeyboard(page).focus();
  await page.keyboard.press("Enter");
  await expect(answers).toHaveText([/^1Yes$/, /^2Yes/, /^3Yes/, /^4No$/]);
});

test("on a phone every option of a permission prompt stays above the chat's text box when the card grows", async ({ page, installation }) => {
  await answerConversation(page, [pushCall]);
  await openApplication(page, installation);
  // チャットを開いてから許可の確認が出て、少しあとに選択肢が描かれる。入力欄から送った1行を、出るきっかけにする。
  await openLocalShell(page);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  const report = (state: string) => programStatusCommand(`${state}:app=claude-code`);
  await page.keyboard.type(`PS1=''; clear; ${report("state=idle")}; read go; ${report("state=blocked:kind=permission")}; sleep 1; ${showCommand({ recorded: "permission/bash-2.1.357-40x24.txt" })}cat -v`);
  await page.keyboard.press("Enter");
  await page.setViewportSize(phoneScreen);
  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await expect(log).toContainText("直しました。");
  // 会話の中身が変わった直後に、前に終わりへ送ったときのスクロールの知らせが届く順番を作る。
  await log.evaluate((element) => {
    const scroller = element.parentElement!;
    new MutationObserver(() => scroller.dispatchEvent(new Event("scroll"))).observe(element, { childList: true, subtree: true });
  });
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  await field.fill("go");
  await field.press("Control+Enter");
  await expect(log.getByRole("button", { name: "No", exact: true })).toBeVisible();
  await expect.poll(async () => (await conversationPlaces(page)).lastBelowBoxTop).toBeLessThanOrEqual(0);
});

// longPlan は、画面に収まらない長さの計画である。
const longPlan = `# 並び順を直す計画\n\n${Array.from({ length: 80 }, (_, index) => `- 確かめること ${index + 1}`).join("\n")}`;

test("a plan is read in its card, and every option stays on the screen however long the plan is", async ({ page, installation }) => {
  await answerConversation(page, [{ id: "t10", kind: "tool", tool: { ...tool("ExitPlanMode", "", { state: "pending" }), plan: longPlan } }]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=blocked:kind=permission:msg=YXBwcm92ZSBwbGFu", { recorded: "permission/plan-2.1.357-80x24.txt" });
  await showView(page, "Chat");
  const plan = page.getByRole("region", { name: "Plan" });
  await expect(plan.getByText("並び順を直す計画")).toBeVisible();
  for (const viewport of [{ width: 1280, height: 800 }, phoneScreen]) {
    await page.setViewportSize(viewport);
    for (const option of ["Yes, and use auto mode", "Yes, manually approve edits", "Tell Claude what to change"]) {
      await expect(page.getByRole("button", { name: option })).toBeInViewport({ ratio: 1 });
    }
    await expect.poll(async () => (await conversationPlaces(page)).lastBelowBoxTop).toBeLessThanOrEqual(0);
  }
  // 終わりまで読める。
  await plan.getByText("確かめること 80").scrollIntoViewIfNeeded();
  await expect(plan.getByText("確かめること 80")).toBeInViewport();
});

test("on a phone the chat takes the place of the key bar, and a question is answered by its options", async ({ page, installation }) => {
  test.setTimeout(90_000);
  await answerConversation(page, [questionCallOf(colorQuestion)]);
  await openApplication(page, installation);
  await runColorQuestionStandIn(page, installation.home);
  await page.setViewportSize(phoneScreen);
  await waitForTerminalLayout(page);
  const rowsInTerminal = await drawnRowCount(page);
  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await expect(log).toContainText("Which color do you like?");
  // チャットはキーバーと入力欄の上に重なる。下のターミナルは行数を保ち、Claude Code は描き直さない。
  expect(await drawnRowCount(page)).toBe(rowsInTerminal);
  // 続けて呼んだ道具は1行にまとまり、開くと呼び出しが出る。
  await expect(log.getByRole("button", { name: "Ran 3 tools (1 failed)" })).toBeVisible();
  // スマホの幅に2つは並ばないので、切り替えはターミナルとチャットを行き来する。
  await expect(page.getByRole("button", { name: "Switch view (now: Chat, next: Terminal)" })).toBeVisible();
  await changeDisplayLanguage(page, "ja");
  await capture(page, "phone-conversation-question");

  // 2番目の選択肢は、下へ1つ移ってから Enter。
  await page.getByRole("log", { name: "Claude Codeとの会話" }).getByRole("button", { name: /Blue/ }).click();
  await page.getByRole("button", { name: /^表示を切り替える/ }).click();
  await expect(page.getByRole("region", { name: /のターミナル$/ })).toContainText("answered:^[[B");
});

test("on a phone a command is picked from the ones offered after a slash, and the work is stopped from the chat", async ({ page, installation }) => {
  test.setTimeout(90_000);
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=working");
  await page.setViewportSize(phoneScreen);
  await showView(page, "Chat");
  await changeDisplayLanguage(page, "ja");
  await expect(page.getByRole("button", { name: "停止" })).toBeVisible();
  await capture(page, "phone-conversation-working");
  await page.getByRole("textbox", { name: "Claude Codeに送信するテキスト" }).fill("/");
  const commands = page.getByRole("listbox", { name: "コマンド" });
  await expect(commands.getByRole("option")).toHaveCount(7);
  await capture(page, "phone-conversation-commands");
  await commands.getByRole("option", { name: /\/compact/ }).click();
  await page.getByRole("button", { name: /^表示を切り替える/ }).click();
  await expect(page.getByRole("region", { name: /のターミナル$/ })).toContainText("/compact");
});

test("the chat shows the terminal's background image until that is turned off in the settings", async ({ page, installation }) => {
  test.setTimeout(90_000);
  const backgrounds = join(installation.home, ".ssh", "sshc", "backgrounds");
  await mkdir(backgrounds, { recursive: true, mode: 0o700 });
  await copyFile(resolve(process.cwd(), "..", "pages", "public", "images", "sftp-desktop.png"), join(backgrounds, "harbour.png"));
  await answerConversation(page, []);
  await openApplication(page, installation);
  // ターミナルの背景に、ライブラリの画像を選ぶ。
  await page.goto(new URL("/settings/terminal", page.url()).toString());
  await page.getByRole("group", { name: "Background image", exact: true }).getByRole("button", { name: "Change", exact: true }).click();
  const library = page.getByRole("dialog", { name: "Background image library" });
  await library.getByText("harbour.png").click();
  await library.getByRole("button", { name: "Use this image", exact: true }).click();
  await saveSettings(page);
  await page.goto(new URL("/terminal", page.url()).toString());
  await runClaudeCodeStandIn(page, "state=working");
  await showView(page, "Chat");
  const chat = page.locator("[data-conversation-background]");
  await expect(chat).toBeVisible();
  await expect(chat).toHaveCSS("background-image", /url\("data:image\/png/);
  await capture(page, "pc-conversation-background");

  if (process.env.SSHC_VISUAL_DIR !== undefined) {
    await page.goto(new URL("/settings/terminal", page.url()).toString());
    await changeDisplayLanguage(page, "ja");
    await page.getByRole("tab", { name: "Claude Codeのチャット", exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "Claude Codeのチャットに背景画像を表示する" })).toBeVisible();
    await capture(page, "settings-terminal-conversation");
    await changeDisplayLanguage(page, "en");
  }
  await openChatSettings(page);
  const shown = page.getByRole("checkbox", { name: "Show the background image in the Claude Code chat" });
  await expect(shown).toBeChecked();
  // 濃さは、ターミナルの背景とは別に選べる。
  await expect(page.getByRole("slider", { name: /^Opacity of the colour over the image in the chat/ })).toHaveValue("80");
  await shown.uncheck();
  await saveSettings(page);
  // 保存した設定は残る。開き直しても、チャットは画像を出さない。
  await page.goto(new URL("/terminal", page.url()).toString());
  await showView(page, "Chat");
  await expect(page.getByRole("log", { name: "Conversation with Claude Code" })).toBeVisible();
  await expect(page.locator("[data-conversation-background]")).toHaveCount(0);
});

test("the chat shows an image and a colour of its own when they are chosen in the settings", async ({ page, installation }) => {
  test.setTimeout(90_000);
  const backgrounds = join(installation.home, ".ssh", "sshc", "backgrounds");
  await mkdir(backgrounds, { recursive: true, mode: 0o700 });
  const pictures = resolve(process.cwd(), "..", "pages", "public", "images");
  await copyFile(join(pictures, "sftp-desktop.png"), join(backgrounds, "harbour.png"));
  await copyFile(join(pictures, "cli-desktop.png"), join(backgrounds, "dunes.png"));
  await answerConversation(page, []);
  await openApplication(page, installation);
  await page.goto(new URL("/settings/terminal", page.url()).toString());
  const library = page.getByRole("dialog", { name: "Background image library" });
  // ターミナルには harbour.png、チャットには dunes.png を選ぶ。
  const chooseImage = async (picker: string, image: string) => {
    await page.getByRole("group", { name: picker, exact: true }).getByRole("button", { name: "Change", exact: true }).click();
    await library.getByText(image).click();
    await library.getByRole("button", { name: "Use this image", exact: true }).click();
  };
  await chooseImage("Background image", "harbour.png");
  await page.getByRole("tab", { name: "Claude Code chat", exact: true }).click();
  await chooseImage("Chat background image", "dunes.png");
  await page.getByRole("group", { name: "Chat background colour" }).getByRole("button", { name: "Custom" }).click();
  await page.getByRole("textbox", { name: "Chat background colour code" }).fill("#1c2b3a");
  await saveSettings(page);

  await page.goto(new URL("/terminal", page.url()).toString());
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Side by side");
  const chat = page.locator("[data-conversation-background]");
  await expect(chat).toHaveCSS("background-image", /url\("data:image\/png/);
  await expect(chat).toHaveCSS("background-color", "rgb(28, 43, 58)");
  // チャットの画像は、ターミナルの画像とは別のものである。
  const images = await page.evaluate(() => ({
    chat: getComputedStyle(document.querySelector("[data-conversation-background]")!).getPropertyValue("--ui-term-image"),
    terminal: getComputedStyle(document.querySelector("[data-term-background]")!).getPropertyValue("--ui-term-image"),
  }));
  expect(images.terminal).toContain("data:image/png");
  expect(images.chat).not.toBe(images.terminal);
  await capture(page, "pc-conversation-own-background");
});

test("a chat background colour that is hard to tell from the chat's text is pointed out in the settings", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openChatSettings(page);
  await page.getByRole("group", { name: "Chat background colour" }).getByRole("button", { name: "Custom" }).click();
  const notice = page.getByText("This colour is hard to tell from the theme's text, so the chat's text will be hard to read.");
  // 始めの色は今の地の色なので、字とは見分けられる。
  await expect(notice).toHaveCount(0);
  // 字と同じ色を地に選ぶ。
  const ink = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--ui-ink").trim());
  await page.getByRole("textbox", { name: "Chat background colour code" }).fill(ink);
  await expect(notice).toBeVisible();
});

test("a background colour chosen for the terminal leaves the chat's own ground as the theme has it", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", standardPresetMetadata({
    appearance: { theme: "dark" },
    terminal: { appearance: { backgroundColor: "#fdf6e3" } },
  }));
  await answerConversation(page, entries);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await expect(page.locator("[data-terminal-host]").first()).toHaveCSS("background-color", "rgb(253, 246, 227)");
  await showView(page, "Chat");
  // チャットの字はテーマの色なので、ダークのテーマの地が明るくなると読めない。
  const panel = page.getByRole("log").locator("xpath=ancestor::*[contains(@class,'h-full')][1]");
  const themeGround = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("div"));
    probe.style.backgroundColor = "var(--ui-term-bg)";
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  });
  expect(themeGround).not.toBe("rgb(253, 246, 227)");
  await expect(panel).toHaveCSS("background-color", themeGround);
});

test("with no image at all, the chat takes the colour chosen in the settings", async ({ page, installation }) => {
  test.setTimeout(90_000);
  await answerConversation(page, []);
  await openApplication(page, installation);
  await openChatSettings(page);
  await page.getByRole("group", { name: "Chat background colour" }).getByRole("button", { name: "Custom" }).click();
  await page.getByRole("textbox", { name: "Chat background colour code" }).fill("#1c2b3a");
  await saveSettings(page);
  await page.goto(new URL("/terminal", page.url()).toString());
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Chat");
  const chat = page.locator("[data-conversation-canvas]");
  await expect(chat).toHaveCSS("background-color", "rgb(28, 43, 58)");
  await expect(chat).toHaveCSS("background-image", "none");
});

test("the conversation runs behind the chat's text box, and its end stops above the box", async ({ page, installation }) => {
  test.setTimeout(90_000);
  // 画面に収まらない長さの会話。
  const earlier = [1, 2, 3].flatMap((round) => entries.map((entry) => ({ ...entry, id: `${entry.id}-${round}` })));
  await answerConversation(page, earlier);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await page.setViewportSize(phoneScreen);
  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  await expect(log).toContainText("直しました。");
  // 会話の区画は入力欄の裏まで続く。終わりまで送ると、最後の発言は入力欄の上で止まる。
  // Markdown を描き終えるまで、会話の高さは決まらない。読み込むあいだは文字のまま出ていて、描き終えると高さが変わり、
  // 終わりへ送り直す。その前に測ってさかのぼると、送り直しがホイールを打ち消すので、箇条書きが描かれるのを待つ。
  await expect(log.locator("li").first()).toBeVisible();
  // 最後の発言と入力欄のあいだには、20px の間が空く（入力欄の枠の余白 6px と、会話の終わりの余白 14px）。
  await expect.poll(async () => (await conversationPlaces(page)).lastBelowBoxTop).toBe(-20);
  const atEnd = await conversationPlaces(page);
  expect(atEnd.scrollerBottom).toBeGreaterThan(atEnd.boxTop);
  // さかのぼると、途中の発言が入力欄の裏に入る。
  await log.hover();
  await page.mouse.wheel(0, -260);
  await expect.poll(async () => (await conversationPlaces(page)).scrollTop).toBeLessThan(atEnd.scrollTop);
  expect((await conversationPlaces(page)).lastBelowBoxTop).toBeGreaterThan(0);
  await expect(field).toBeVisible();
  await changeDisplayLanguage(page, "ja");
  await capture(page, "phone-conversation-behind-box");
});

test("on a phone the end of the conversation stays above the text box when the keyboard takes part of the screen", async ({ page, installation }) => {
  test.setTimeout(90_000);
  // 画面に収まらない長さの会話。
  const long = [1, 2, 3].flatMap((round) => entries.map((entry) => ({ ...entry, id: `${entry.id}-${round}` })));
  await answerConversation(page, long);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await page.setViewportSize(phoneScreen);
  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await expect(log.locator("li").first()).toBeVisible();
  await expect.poll(async () => (await conversationPlaces(page)).lastBelowBoxTop).toBeLessThanOrEqual(0);

  // キーボードは画面の下を取り、アプリの見える高さだけが縮む。終わりを見ていた人には、最後の発言が見えたままになる。
  await page.setViewportSize(phoneScreenWithKeyboard);
  await expect.poll(async () => (await conversationPlaces(page)).lastBelowBoxTop).toBeLessThanOrEqual(0);
  await page.setViewportSize(phoneScreen);
  await expect.poll(async () => (await conversationPlaces(page)).lastBelowBoxTop).toBeLessThanOrEqual(0);

  // さかのぼって読んでいる人の位置は、キーボードが出ても動かさない。
  await log.hover();
  await page.mouse.wheel(0, -600);
  await expect.poll(async () => (await conversationPlaces(page)).lastBelowBoxTop).toBeGreaterThan(0);
  // ホイールの送りは少しずつ進む。続けて測った位置が同じになるまで待つ。
  let readingEarlier = Number.NaN;
  await expect.poll(async () => {
    const before = readingEarlier;
    readingEarlier = (await conversationPlaces(page)).scrollTop;
    return readingEarlier === before;
  }).toBe(true);
  await page.setViewportSize(phoneScreenWithKeyboard);
  await expect.poll(() => page.evaluate(() => document.querySelector('[role="log"]')!.parentElement!.clientHeight)).toBeLessThan(phoneScreenWithKeyboard.height);
  expect((await conversationPlaces(page)).scrollTop).toBe(readingEarlier);
});

test("words in the chat can be selected, and stay selected while the chat reads the conversation again", async ({ page, installation }) => {
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  const selected = () => page.evaluate(() => window.getSelection()?.toString() ?? "");
  // Claude の返事も、自分の発言も、言葉を選べる。
  await log.getByText("並び順を決めている場所を確認します。").dblclick();
  await expect.poll(selected).not.toBe("");
  await log.getByText(/^SFTPの一覧の並び順/).dblclick();
  await expect.poll(selected).not.toBe("");
  // 画面は会話を数秒ごとに読み直す。読み直しても、選んだ言葉は選んだままである。
  for (let read = 0; read < 2; read += 1) await page.waitForResponse("**/api/v1/terminal/sessions/*/conversation*");
  expect(await selected()).not.toBe("");
});

test("the chat's text box grows with its lines and never scrolls by itself", async ({ page, installation }) => {
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Chat");
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  const overflow = () => field.evaluate((element) => element.scrollHeight - element.clientHeight);
  // 1行でも、行が増えて欄が伸びても、欄の中はスクロールしない。
  await expect(field).toBeVisible();
  expect(await overflow()).toBe(0);
  await field.fill("1\n2\n3");
  await expect.poll(overflow).toBe(0);
  // 欄の上限を超えた分はスクロールで読む。スクロールバーは出さない。
  await expect(field).toHaveCSS("scrollbar-width", "none");
});

test("the chat's buttons sit beside one line of text, and below the text from its second line", async ({ page, installation }) => {
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Chat");
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  const card = field.locator("xpath=..");
  const attach = card.getByRole("button", { name: "Attach an image" });
  const send = card.getByRole("button", { name: "Send" });
  const boxes = async () => ({ field: (await field.boundingBox())!, attach: (await attach.boundingBox())!, send: (await send.boundingBox())! });
  const besideButtons = async () => {
    const now = await boxes();
    return now.field.x >= now.attach.x + now.attach.width - 1 && now.field.x + now.field.width <= now.send.x + 1 && now.field.y < now.attach.y + now.attach.height;
  };
  // ボタンの押せる範囲は、見える丸より大きく欄に少し重なる。欄の下の端が、ボタンの中ほどより上にあればよい。
  const aboveButtons = async () => {
    const now = await boxes();
    return now.field.y + now.field.height <= now.attach.y + now.attach.height / 2 && now.field.x < now.attach.x + now.attach.width;
  };
  // 1行のあいだは、画像のボタンと送信のあいだに欄を置く。
  await field.fill("SFTPの一覧");
  await expect.poll(besideButtons).toBe(true);
  const before = await boxes();
  // 2行目に入ると、欄を幅いっぱいに広げ、ボタンは動かさずに欄の下の段に置く。
  await field.fill("SFTPの一覧\nテストも足して");
  await expect.poll(aboveButtons).toBe(true);
  const after = await boxes();
  expect(after.attach.x).toBe(before.attach.x);
  expect(after.send.x).toBe(before.send.x);
  // 1行に戻すと、ボタンの横に戻る。
  await field.fill("SFTP");
  await expect.poll(besideButtons).toBe(true);
});

test("the top of the chat's text box fades only while lines above are scrolled out of it", async ({ page, installation }) => {
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Chat");
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  const mask = () => field.evaluate((element) => getComputedStyle(element).maskImage);
  const lines = (count: number) => Array.from({ length: count }, (_, index) => `${index + 1}行目`).join("\n");
  // 欄に収まる6行では、ぼかさない。
  await field.fill(lines(6));
  await field.press("ControlOrMeta+End");
  await expect.poll(mask).toBe("none");
  // 収まらない分が上に隠れると、上の端をぼかして続きがあることを示す。
  await field.fill(lines(9));
  await field.press("ControlOrMeta+End");
  await expect.poll(mask).not.toBe("none");
  // 先頭まで戻すと、上に隠れた行は無いので、ぼかさない。
  await field.press("ControlOrMeta+Home");
  await expect.poll(mask).toBe("none");
});

test("with reduced motion, the chat's text box changes its shape at once", async ({ page, installation }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Chat");
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
  // 2行目に入ったら、次の描画までに形を変え終える。動きの長さだけ省いて、順番に動かすための待ちを残すと、
  // 形が2回に分けて飛ぶ。
  await field.fill("SFTPの一覧\nテストも足して");
  const stackedAtOnce = await field.evaluate(async (element) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const attach = element.parentElement!.querySelector('button[aria-label="Attach an image"]')!.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return box.bottom <= attach.top + attach.height / 2 && box.left < attach.right;
  });
  expect(stackedAtOnce).toBe(true);
});

test("with reduced motion, the chat opens at the end of the conversation, above its text box", async ({ page, installation }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  // 画面に収まらない長さの会話。
  const replies = Array.from({ length: 4 }, (_, index) => ({ id: `r${index}`, kind: "reply", text: `返事 ${index}\n\n- 一つ目\n- 二つ目` }));
  await answerConversation(page, [...entries, ...replies, pushCall]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=blocked:kind=permission");
  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await expect(log).toContainText("Allow Bash to run?");
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
  // 終わりまで送ると、残りのスクロールは無く、最後のカードは入力欄の上で止まる。
  await expect.poll(async () => (await conversationPlaces(page)).leftToScroll).toBe(0);
  expect((await conversationPlaces(page)).lastBelowBoxTop).toBeLessThanOrEqual(0);
});

test("earlier messages are loaded into the chat, and what waits in the queue is shown at its end", async ({ page, installation }) => {
  test.setTimeout(90_000);
  const before = [
    { id: "u0", kind: "prompt", text: "まず、いまの並び順のテストを見せて。" },
    { id: "a0", kind: "reply", text: "並び順のテストは `entryOrder.test.ts` にあります。" },
  ];
  await answerConversation(page, [], { earlier: before, queued: ["ローカルの一覧も同じにして"] });
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=working");
  await page.setViewportSize(phoneScreen);
  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  // 順番を待っている発言は、会話の終わりに出る。
  await expect(log.getByText("ローカルの一覧も同じにして")).toBeVisible();
  await expect(log.getByText("Queued")).toBeVisible();
  await capture(page, "phone-conversation-queued");

  await expect(log).not.toContainText("まず、いまの並び順のテストを見せて。");
  await log.getByRole("button", { name: "Load earlier messages" }).click();
  await expect(log).toContainText("まず、いまの並び順のテストを見せて。");
  // 記録の始めまで読むと、読み込むボタンは無くなる。
  await expect(log.getByRole("button", { name: "Load earlier messages" })).toHaveCount(0);
  await capture(page, "phone-conversation-earlier");
});

test("scrolling back to the start of the chat loads the earlier messages without the button, unless that is turned off in the settings", async ({ page, installation }) => {
  test.setTimeout(120_000);
  const before = [{ id: "u0", kind: "prompt", text: "まず、いまの並び順のテストを見せて。" }];
  // 画面に収まらない長さの会話。
  const long = [1, 2, 3].flatMap((round) => entries.map((entry) => ({ ...entry, id: `${entry.id}-${round}` })));
  await answerConversation(page, long, { earlier: before });
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await page.setViewportSize(phoneScreen);
  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await expect(log.locator("li").first()).toBeVisible();
  await expect.poll(async () => (await conversationPlaces(page)).leftToScroll).toBe(0);
  await expect(log).not.toContainText("まず、いまの並び順のテストを見せて。");
  // 始めまでさかのぼると、ボタンを押さなくても前の発言が出る。
  await log.hover();
  await page.mouse.wheel(0, -20_000);
  await expect(log).toContainText("まず、いまの並び順のテストを見せて。");

  // 設定でオフにすると、さかのぼっても読み込まず、ボタンが残る。
  await page.setViewportSize({ width: 1440, height: 860 });
  await openChatSettings(page);
  await page.getByRole("checkbox", { name: "Load earlier messages when you scroll back to them" }).uncheck();
  await saveSettings(page);
  await page.goto(new URL("/terminal", page.url()).toString());
  await page.setViewportSize(phoneScreen);
  await expect(log.locator("li").first()).toBeVisible();
  await expect.poll(async () => (await conversationPlaces(page)).leftToScroll).toBe(0);
  await log.hover();
  await page.mouse.wheel(0, -20_000);
  await expect.poll(async () => (await conversationPlaces(page)).scrollTop).toBe(0);
  await expect(log.getByRole("button", { name: "Load earlier messages" })).toBeVisible();
  await expect(log).not.toContainText("まず、いまの並び順のテストを見せて。");
});

test("an image pasted with a prompt, and one in a tool's result, are shown in the chat", async ({ page, installation }) => {
  const picture = await readFile(resolve(process.cwd(), "..", "pages", "public", "images", "sftp-desktop.png"));
  const asked: string[] = [];
  await page.route("**/api/v1/terminal/sessions/*/conversation/images/*", (route) => {
    asked.push(new URL(route.request().url()).pathname.split("/").at(-1) ?? "");
    return route.fulfill({ contentType: "image/png", body: picture });
  });
  await answerConversation(page, [
    { id: "u9", kind: "prompt", text: "この画面の一覧の並びを直して。", images: [{ id: "4096-1", mediaType: "image/png" }] },
    { id: "t9", kind: "tool", tool: tool("Read", "/work/pelican/shot.png"), images: [{ id: "8192-0-0", mediaType: "image/png" }] },
  ]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  // 発言の画像はすぐ出る。道具の結果の画像は、呼び出しを開くまで取りに行かない。
  await expect(log.getByRole("img", { name: "Image" })).toHaveCount(1);
  expect(asked).toEqual(["4096-1"]);
  await log.getByRole("button", { name: /Read \/work\/pelican\/shot\.png/ }).click();
  await expect(log.getByRole("img", { name: "Image" })).toHaveCount(2);
  await capture(page, "pc-conversation-images");
});

test("the view chosen in one terminal is kept for every terminal, and side by side is the terminal on a phone", async ({ page, installation }) => {
  test.setTimeout(90_000);
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Side by side");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await expect(log).toBeVisible();
  // 開き直しても、選んだ表示のまま。別のターミナルも同じ表示で開く。
  await page.reload();
  await expect(page.getByRole("button", { name: "Switch view (now: Side by side, next: Chat)" }).first()).toBeVisible({ timeout: 20_000 });
  await runClaudeCodeStandIn(page, "state=idle");
  await expect(page.getByRole("button", { name: "Switch view (now: Side by side, next: Chat)" }).last()).toBeVisible();
  // スマホの幅には2つを並べられない。横並びを選んでいるときは、ターミナルを出す。
  await page.setViewportSize(phoneScreen);
  await expect(page.getByRole("button", { name: "Switch view (now: Terminal, next: Chat)" }).last()).toBeVisible();
  await expect(log).toHaveCount(0);
});

test("what is typed after moving to a chat, or after answering its card, goes into the chat's text box and not into the terminal behind it", async ({ page, installation }) => {
  test.setTimeout(90_000);
  await answerConversation(page, [pushCall]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=blocked:kind=permission", permissionPromptWithoutOptions);
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  await showView(page, "Chat");
  const allow = page.getByRole("button", { name: "Allow", exact: true });
  await expect(allow).toBeVisible();

  // ほかのセッションへ移って戻る。
  await openLocalShell(page);
  await expect(allow).toBeHidden();
  await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: /^cat/ }).click();
  await expect(allow).toBeVisible();
  await expect(field).toBeFocused();
  // ターミナルに打つと、先頭の「1」が許可の答えになる。
  await page.keyboard.type("1st plan");
  await expect(field).toHaveValue("1st plan");

  // カードのボタンで答えたあとも、続けて打つ文は入力欄に入る。
  await allow.click();
  await expect(field).toBeFocused();
  await page.keyboard.type(" please");
  await expect(field).toHaveValue("1st plan please");

  // ターミナルに答えたのは、カードの番号だけである。横並びでは、見えているターミナルにそのまま打てる。
  await page.getByRole("button", { name: "Answer in the terminal" }).click();
  await expect(terminalKeyboard(page)).toBeFocused();
  await showView(page, "Side by side");
  const terminal = page.locator("[data-terminal-host]:visible");
  await terminal.click();
  await page.keyboard.type("typed");
  await expect(terminal).toContainText("1typed");
  await expect(terminal).not.toContainText("plan");
});

test("several questions are answered together from the chat, one key at a time", async ({ page, installation }) => {
  await answerConversation(page, [questionCallOf(colorQuestion, sizesQuestion)]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=blocked:kind=question", { recorded: "question/several-questions-2.1.357-80x24.txt" });
  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  const send = log.getByRole("button", { name: "Send answers" });
  await log.getByRole("radio", { name: /Blue/ }).click();
  // どの問いにも答えるまでは送れない。
  await expect(send).toBeDisabled();
  await log.getByRole("checkbox", { name: /Large/ }).click();
  await log.getByRole("checkbox", { name: /Small/ }).click();
  await capture(page, "conversation-several-questions");
  await send.click();
  // 送ったあとは、Claude Code が問いを閉じるまで、もう1度は送れない（番号のキーは選ぶ・外すの切り替えである）。
  await expect(send).toBeDisabled();
  // 1つ選ぶ問いは番号（2）で選び、いくつも選べる問いは番号（1、2）で選んでから → で進み、Enter で送る。
  await showView(page, "Terminal");
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText("212^[[C");
});

test("the options of each question stand apart from its text", async ({ page, installation }) => {
  await answerConversation(page, [severalQuestionsCall]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=blocked:kind=question");
  await showView(page, "Chat");
  const questions = page.getByRole("log", { name: "Conversation with Claude Code" }).getByRole("group");
  await expect(questions).toHaveCount(2);
  // 1つ選ぶ質問も、いくつも選べる質問も、文と最初の選択肢の間を同じだけ空ける。
  const gaps = await questions.evaluateAll((groups) => groups.map((group) =>
    Math.round(group.querySelector("button")!.getBoundingClientRect().top - group.querySelector("legend")!.getBoundingClientRect().bottom)));
  expect(gaps).toEqual([8, 8]);
});

test("answers that could not be sent stay chosen in the chat", async ({ page, installation }) => {
  await answerConversation(page, [severalQuestionsCall]);
  await openApplication(page, installation);
  // 質問がターミナルの画面に見つからない。Claude Code が画面の言葉を変えたときも、こうなる。
  await runClaudeCodeStandIn(page, "state=blocked:kind=question");
  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await log.getByRole("radio", { name: /ファイルを選ぶダイアログも/ }).click();
  await log.getByRole("checkbox", { name: /lint/ }).click();
  await log.getByRole("button", { name: "Send answers" }).click();
  // 残りをターミナルで答えてもらうため、ターミナルに切り替わる。
  await expect(page.getByRole("button", { name: /now: Terminal/ })).toBeVisible();
  await showView(page, "Chat");
  await expect(log.getByRole("radio", { name: /ファイルを選ぶダイアログも/ })).toBeChecked();
  await expect(log.getByRole("checkbox", { name: /lint/ })).toBeChecked();
  await expect(log.getByRole("button", { name: "Send answers" })).toBeEnabled();
});

test("an image attached in the chat is handed to Claude Code before the text is sent", async ({ page, installation }) => {
  await answerConversation(page, []);
  let received = 0;
  await page.route("**/api/v1/terminal/sessions/*/conversation/images", async (route) => {
    received = route.request().postDataBuffer()?.length ?? 0;
    await route.fulfill({ status: 201, json: { path: "/tmp/sshc-attached/pelican.png" } });
  });
  await openApplication(page, installation);
  // Claude Code は、貼り付けた場所の画像を読むと、入力欄に [Image #n] の印を出す。それを真似る。
  await runClaudeCodeStandIn(page, "state=idle");
  await terminalKeyboard(page).focus();
  await page.keyboard.press("Control+c");
  await page.keyboard.type("stty -icanon; perl -e '$|=1; print qq([Image #1]) while sysread(STDIN, $b, 4096)'");
  await page.keyboard.press("Enter");
  await showView(page, "Chat");

  const picture = Buffer.from(onePixelPNG, "base64");
  await page.locator("input[type=file]").last().setInputFiles({ name: "pelican.png", mimeType: "image/png", buffer: picture });
  const attached = page.getByRole("list", { name: "Attached images" });
  await expect(attached.getByRole("listitem")).toHaveCount(1);
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  await field.fill("what is in this picture");
  await capture(page, "conversation-image-attached");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await expect(attached).toHaveCount(0);
  expect(received).toBe(picture.length);
  await showView(page, "Terminal");
  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await expect(terminal).toContainText("/tmp/sshc-attached/pelican.png");
  await expect(terminal).toContainText("what is in this picture");
});

// onePixelPNG は、貼り付けや添付に使う、1ピクセルの PNG である。
const onePixelPNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

// copyImage は、クリップボードを、文字の無い、画像（onePixelPNG）だけにする。
async function copyImage(page: Page) {
  await page.evaluate(async (encoded) => {
    const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
    await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
  }, onePixelPNG);
}

// 貼り付けは、ブラウザの paste イベントで届くもの（Ctrl+V）と、クリップボードを読みに行くもの（右クリック）がある。
for (const pasting of ["Control+v", "right click"] as const) {
  test(`an image pasted into the terminal with ${pasting} is handed to Claude Code as a file`, async ({ page, context, installation }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await answerConversation(page, []);
    let received: Buffer = Buffer.alloc(0);
    await page.route("**/api/v1/terminal/sessions/*/conversation/images", async (route) => {
      received = route.request().postDataBuffer() ?? received;
      await route.fulfill({ status: 201, json: { path: "/tmp/sshc-attached/dunlin.png" } });
    });
    await openApplication(page, installation);
    // Claude Code は、貼り付けた場所の画像を読むと、入力欄に [Image #n] の印を出す。それを真似る。
    await runClaudeCodeStandIn(page, "state=idle");
    await terminalKeyboard(page).focus();
    await page.keyboard.press("Control+c");
    await page.keyboard.type("stty -icanon; perl -e '$|=1; print qq([Image #1]) while sysread(STDIN, $b, 4096)'");
    await page.keyboard.press("Enter");
    const terminal = page.getByRole("region", { name: /^Terminal for / });
    await expect(terminal).toContainText("sysread");
    await copyImage(page);

    if (pasting === "right click") await terminalScreen(page).click({ button: "right", position: { x: 20, y: 20 } });
    else await page.keyboard.press(pasting);

    await expect(terminal).toContainText("/tmp/sshc-attached/dunlin.png");
    // ブラウザはクリップボードの画像を PNG に書き直すので、中身は比べず、PNG であることを確かめる。
    expect(received.subarray(0, 8).toString("latin1")).toBe("\x89PNG\r\n\x1a\n");
    // Claude Code が読んだ印が出たら、送信中の知らせは消える。
    await expect(terminal).toContainText("[Image #1]");
    await expect(page.getByText("Sending the image to Claude Code…")).toHaveCount(0);
  });
}

test("an image pasted into a terminal that is not running Claude Code is not sent, and the reason is said", async ({ page, context, installation }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApplication(page, installation);
  await openLocalShell(page);
  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await expect(terminal).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  await copyImage(page);

  await page.keyboard.press("Control+v");

  await expect(page.getByText("The image cannot be pasted: Claude Code was not found in this terminal.")).toBeVisible();
  // 前面に Claude Code がいないのは、貼り付けただけで起きることなので、共通の失敗の知らせは出さない。
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("on a phone several questions and an attached image fit the width, and the menu has no prompt jumps", async ({ page, installation }) => {
  test.setTimeout(90_000);
  await answerConversation(page, [severalQuestionsCall]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=blocked:kind=question");
  await page.setViewportSize(phoneScreen);
  await waitForTerminalLayout(page);
  // スマホの［…］には、プロンプトへ移る項目を置かない（ユーザーの判断、2026-12-03）。
  await page.getByRole("button", { name: "More terminal actions" }).click();
  const menu = page.getByRole("menu", { name: "More terminal actions" });
  await expect(menu.getByRole("menuitem", { name: "Find" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /prompt/i })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await showView(page, "Chat");
  const log = page.getByRole("log", { name: "Conversation with Claude Code" });
  await log.getByRole("checkbox", { name: /lint/ }).click();
  // 選択肢と送信は、画面の幅からはみ出さない。
  const width = await log.evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
  expect(width.scroll).toBeLessThanOrEqual(width.client);
  await changeDisplayLanguage(page, "ja");
  await capture(page, "phone-conversation-several-questions");
});

test("on a phone a long path in a reply's code breaks at the end of the line, not before it", async ({ page, installation }) => {
  const path = "/home/pelican/projects/mirage/web/src/sftp/entryOrder.ts";
  await answerConversation(page, [{ id: "a4", kind: "reply", text: `原因は \`${path}\` の \`compareEntries\` でした。` }]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await page.setViewportSize(phoneScreen);
  await showView(page, "Chat");
  const code = page.getByRole("log", { name: "Conversation with Claude Code" }).locator("code", { hasText: path });
  await expect(code).toBeVisible();
  // パスは、前の文と同じ行から始まる。丸ごと次の行へ送ると、前の行の終わりが空く。
  const lines = await code.evaluate((element) => {
    const before = document.createRange();
    before.selectNodeContents(element.previousSibling!);
    const middle = (rectangle: DOMRect) => rectangle.top + rectangle.height / 2;
    return { before: middle(before.getBoundingClientRect()), code: middle(element.getClientRects()[0]!), count: element.getClientRects().length };
  });
  expect(Math.abs(lines.code - lines.before)).toBeLessThan(4);
  expect(lines.count).toBeGreaterThan(1);
});

test("on a phone the remove button of an attached image is a small disc on the image's corner, with a 44px place to press", async ({ page, installation }) => {
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await page.setViewportSize(phoneScreen);
  await showView(page, "Chat");
  const picture = Buffer.from(onePixelPNG, "base64");
  await page.locator("input[type=file]").last().setInputFiles({ name: "pelican.png", mimeType: "image/png", buffer: picture });
  const attached = page.getByRole("list", { name: "Attached images" });
  const remove = attached.getByRole("button", { name: "Remove the image" });
  const image = await attached.getByRole("img").boundingBox();
  const place = await remove.boundingBox();
  const disc = await remove.locator("span").first().boundingBox();
  if (image === null || place === null || disc === null) throw new Error("the attached image is not drawn");
  // 押せる範囲は指の 44px。見える丸は小さく、画像の右上の角に中心を置くので、画像はほとんど隠れない。
  expect(place.width).toBeGreaterThanOrEqual(44);
  expect(place.height).toBeGreaterThanOrEqual(44);
  expect(disc.width).toBeLessThanOrEqual(22);
  expect(Math.abs(disc.x + disc.width / 2 - (image.x + image.width))).toBeLessThan(1.5);
  expect(Math.abs(disc.y + disc.height / 2 - image.y)).toBeLessThan(1.5);
  await remove.click();
  await expect(attached).toHaveCount(0);
});

// codeReply は、コードブロックを持つ返事である。チャットの見た目の検査が、コードブロックの大きさも読む。
const codeReply = { id: "a5", kind: "reply", text: "直した所です。\n\n```ts\nconst byKind = kindRank(left) - kindRank(right);\n```" };

// chatLook は、チャットの文のフォントサイズと行の高さ（[大きさ, 行の高さ]）、字体、幅と間を、画面が描いたまま px で
// 読む。端数は 0.1px に丸める。
function chatLook(page: Page) {
  return page.getByRole("log", { name: "Conversation with Claude Code" }).evaluate((log) => {
    const pixels = (value: string | number) => Math.round(Number.parseFloat(String(value)) * 10) / 10;
    const style = (element: Element) => getComputedStyle(element);
    const text = (element: Element) => [pixels(style(element).fontSize), pixels(style(element).lineHeight)];
    const gap = (above: Element, below: Element) => pixels(below.getBoundingClientRect().top - above.getBoundingClientRect().bottom);
    const reply = [...log.querySelectorAll("p")].find((paragraph) => paragraph.textContent === "並び順を決めている場所を確認します。")!;
    const prompt = [...log.querySelectorAll("div")].find((bubble) => bubble.children.length === 0 && bubble.textContent?.startsWith("SFTPの一覧の並び順") === true)!;
    const list = log.querySelector("ul")!;
    const field = document.querySelector('textarea[aria-label="Text to send to Claude Code"]')!;
    return {
      reply: text(reply),
      replyFont: style(reply).fontFamily,
      prompt: text(prompt),
      code: pixels(style(log.querySelector("p code")!).fontSize),
      codeBlock: text(log.querySelector("pre")!),
      // 入力欄は [大きさ, 行の高さ, 上の余白]。
      field: [...text(field), pixels(style(field).paddingTop)],
      width: style(log).maxWidth,
      messageGap: gap(log.children[0]!, log.children[1]!),
      paragraphGap: gap(list.previousElementSibling!, list),
    };
  });
}

test("with nothing chosen, the chat's text keeps its sizes on a PC and a phone", async ({ page, installation }) => {
  test.setTimeout(90_000);
  await answerConversation(page, [codeReply]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Chat");
  await expect(page.getByRole("log", { name: "Conversation with Claude Code" }).locator("pre")).toBeVisible();
  // PC の返事は 13px で、行は 22px。自分の発言は 13px で、行は 20px。コードは 12px。
  expect(await chatLook(page)).toMatchObject({
    reply: [13, 22], prompt: [13, 20], code: 12, codeBlock: [12, 18], field: [13, 24, 10], width: "768px", messageGap: 12, paragraphGap: 8,
  });
  expect((await chatLook(page)).replyFont).toContain("ui-sans-serif");

  // スマホの返事は 16px で、行は 26px。自分の発言も同じ大きさで、文の中のコードは 14px、コードブロックは 12px。発言と段落の間は PC より広い。
  // 入力欄は、フォーカスで拡大するブラウザがあるので 16px にする。
  await page.setViewportSize(phoneScreen);
  await expect.poll(async () => (await chatLook(page)).reply).toEqual([16, 26]);
  expect(await chatLook(page)).toMatchObject({ prompt: [16, 26], code: 14, codeBlock: [12, 18], field: [16, 24, 10], messageGap: 22, paragraphGap: 12 });
});

// chooseChatLook は、Settings → Terminal でチャットの見た目を選んで保存する。
async function chooseChatLook(page: Page, look: { fontSize: string; width: string; font: string; spacing: string }) {
  await openChatSettings(page);
  await page.getByRole("spinbutton", { name: "Chat font size" }).fill(look.fontSize);
  await page.getByRole("combobox", { name: "Chat width" }).selectOption({ label: look.width });
  await page.getByRole("combobox", { name: "Chat font family" }).selectOption({ label: look.font });
  await page.getByRole("combobox", { name: "Chat spacing" }).selectOption({ label: look.spacing });
  await saveSettings(page);
  await page.goto(new URL("/terminal", page.url()).toString());
}

test("with sending by Enter turned off in the settings, Enter starts a new line in the chat on a PC and Shift+Enter sends", async ({ page, installation }) => {
  test.setTimeout(90_000);
  await answerConversation(page, []);
  await openApplication(page, installation);
  await openChatSettings(page);
  await page.getByRole("checkbox", { name: "Send with Enter in the chat on a PC" }).uncheck();
  await saveSettings(page);
  await page.goto(new URL("/terminal", page.url()).toString());
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Chat");
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  await field.fill("push the branch too");
  await field.press("Enter");
  await expect(field).toHaveValue("push the branch too\n");
  await field.press("Backspace");
  await field.press("Shift+Enter");
  await expect(field).toHaveValue("");
});

test("Ctrl with + and - in the chat changes the size of the chat's text, and Ctrl+0 puts the chosen size back", async ({ page, installation }) => {
  test.setTimeout(90_000);
  await answerConversation(page, [codeReply]);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Chat");
  await expect(page.getByRole("log", { name: "Conversation with Claude Code" }).locator("pre")).toBeVisible();
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  await field.focus();
  await page.keyboard.press("Control+=");
  await page.keyboard.press("Control+=");
  await expect.poll(async () => (await chatLook(page)).reply[0]).toBe(15);
  await page.keyboard.press("Control+-");
  await expect.poll(async () => (await chatLook(page)).reply[0]).toBe(14);
  await page.keyboard.press("Control+0");
  await expect.poll(async () => (await chatLook(page)).reply[0]).toBe(13);
});

test("the chat's font size, width, font and spacing chosen in the settings change the chat on a PC and a phone", async ({ page, installation }) => {
  test.setTimeout(120_000);
  await answerConversation(page, [codeReply]);
  await openApplication(page, installation);
  await chooseChatLook(page, { fontSize: "18", width: "Wide (1100px)", font: "Same as the terminal", spacing: "Relaxed" });
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Chat");
  await expect(page.getByRole("log", { name: "Conversation with Claude Code" }).locator("pre")).toBeVisible();
  // 行の高さは「倍率 × フォントサイズ」。ゆったりの倍率は 1.95。自分の発言は今の倍率（20/13）のまま。
  // コードは返事の文に比例する（PC の今の 12/13）。入力欄の行は 1.5 倍で、1行の欄を 44px に保つよう余白を減らす。
  expect(await chatLook(page)).toMatchObject({
    reply: [18, 35.1], prompt: [18, 27.7], code: 16.6, codeBlock: [16.6, 24.9], field: [18, 27, 8.5], width: "1100px", messageGap: 24, paragraphGap: 14,
  });
  expect((await chatLook(page)).replyFont).toContain("monospace");

  // 数字を入れると、スマホでも同じ大きさになる。コードはスマホの今の比（14/16）で、自分の発言の行はスマホの今の
  // 倍率（26/16）で比例する。
  await page.setViewportSize(phoneScreen);
  await expect.poll(async () => (await chatLook(page)).code).toBe(15.8);
  expect(await chatLook(page)).toMatchObject({ reply: [18, 35.1], prompt: [18, 29.3], field: [18, 27, 8.5], messageGap: 24, paragraphGap: 14 });
});

test("on a phone the chat's text box stays at 16px when a smaller chat font size is chosen", async ({ page, installation }) => {
  test.setTimeout(120_000);
  await answerConversation(page, [codeReply]);
  await openApplication(page, installation);
  await chooseChatLook(page, { fontSize: "14", width: "Narrow (560px)", font: "Same as the app", spacing: "Compact" });
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Chat");
  await expect(page.getByRole("log", { name: "Conversation with Claude Code" }).locator("pre")).toBeVisible();
  expect(await chatLook(page)).toMatchObject({ reply: [14, 20.3], field: [14, 24, 10], width: "560px", messageGap: 6, paragraphGap: 4 });
  expect((await chatLook(page)).replyFont).toContain("ui-sans-serif");

  // スマホの入力欄は、フォーカスで拡大するブラウザがあるので、16px より小さくしない。
  await page.setViewportSize(phoneScreen);
  await expect.poll(async () => (await chatLook(page)).field).toEqual([16, 24, 10]);
  expect((await chatLook(page)).reply).toEqual([14, 20.3]);
});

test("a half-written message stays with its session until it is sent, the session is closed or the vault is locked", async ({ page, installation }) => {
  test.setTimeout(90_000);
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  await showView(page, "Chat");
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  await field.fill("テストも足して");
  const sessions = page.getByRole("list", { name: "Open sessions" }).getByRole("listitem");

  // ほかのセッションの入力欄には出ず、戻ると残っている。
  await runClaudeCodeStandIn(page, "state=idle");
  await expect(sessions).toHaveCount(2);
  await expect(field).toHaveValue("");
  await sessions.first().getByRole("button").first().click();
  await expect(field).toHaveValue("テストも足して");

  // 読み込み直しても残る。
  await page.reload();
  await expect(field).toHaveValue("テストも足して");
  const draftKeys = () => page.evaluate(() => Object.keys(window.sessionStorage).filter((key) => key.includes("draft")));
  expect(await draftKeys()).toHaveLength(1);

  // 送ると消え、ブラウザにも残らない。
  await field.press("Enter");
  await expect(field).toHaveValue("");
  expect(await draftKeys()).toEqual([]);

  // セッションを閉じると消える。
  await field.fill("閉じるセッションの文");
  await sessions.first().hover();
  await sessions.first().getByRole("button", { name: /^Close / }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await expect(sessions).toHaveCount(1);
  await expect.poll(draftKeys).toEqual([]);

  // Vault をロックすると消える。ロックを解除しても戻らない。
  await expect(field).toHaveValue("");
  await field.fill("ロックで消える文");
  expect(await draftKeys()).toHaveLength(1);
  await page.getByRole("button", { name: /^Search/ }).first().click();
  await page.getByRole("searchbox", { name: "Search sessions, hosts, files, snippets and settings" }).fill("Lock the vault");
  await page.getByRole("option", { name: /Lock the vault/ }).click();
  await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
  expect(await draftKeys()).toEqual([]);
});

test("while the chat covers the terminal, nothing opens the terminal's search behind it", async ({ page, installation }) => {
  await answerConversation(page, []);
  await openApplication(page, installation);
  await runClaudeCodeStandIn(page, "state=idle");
  const find = page.getByRole("button", { name: "Find", exact: true });
  const searchInput = page.getByRole("textbox", { name: "Search terminal output" });
  const field = page.getByRole("textbox", { name: "Text to send to Claude Code" });
  await expect(find).toBeVisible();
  await find.click();
  await expect(searchInput).toBeFocused();

  // 検索を開いたままチャットへ切り替えると、検索は閉じ、打つ場所はチャットの入力欄になる。
  await showView(page, "Chat");
  await expect(searchInput).toHaveCount(0);
  await expect(find).toHaveCount(0);
  await field.click();

  // ショートカットでも開かない。打った文字はチャットの入力欄に入る。
  await page.keyboard.press("Control+f");
  await page.keyboard.type("draft");
  await expect(field).toHaveValue("draft");
  await expect(searchInput).toHaveCount(0);

  // コマンドの検索から選んだときは、開けない理由を伝える。
  await page.keyboard.press("Control+k");
  await page.getByRole("searchbox", { name: "Search sessions, hosts, files, snippets and settings" }).fill("terminal search");
  await page.getByRole("option", { name: /Terminal search/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Switch to the terminal view to search" })).toBeVisible();
  await expect(searchInput).toHaveCount(0);
  await expect(field).toBeFocused();

  // ターミナルの表示に戻ると、検索は閉じたままで、もう一度開ける。
  await showView(page, "Terminal");
  await expect(searchInput).toHaveCount(0);
  await find.click();
  await expect(searchInput).toBeFocused();
});
