import type { Page } from "@playwright/test";
import { openShellAsClaudeCode, prompt, reply, serveConversation, showChatAlone, type ServedConversation } from "./support/claudeCodeConversation";
import { expect, openApplication, openSection, test } from "./support/environment";

test.use({ viewport: { width: 1280, height: 800 } });

const phoneScreen = { width: 412, height: 842 };
// longConversation は、どの大きさの画面でも何画面ぶんにもなる会話である。
const longConversation = Array.from({ length: 24 }, (_, index) => [
  prompt(`u${index}`, `依頼 ${index + 1}`),
  reply(`a${index}`, `返事 ${index + 1}\n\n並び順を決めている場所を読み、フォルダを先に並べるように直しました。`),
]).flat();
const pushCall = { id: "t1", kind: "tool", tool: { name: "Bash", summary: "git push origin fix/sort-order", detail: "", detailKind: "plain", output: "", state: "pending" } };

const conversationLog = (page: Page) => page.getByRole("log", { name: "Conversation with Claude Code" });
const toTheEnd = (page: Page) => page.getByRole("button", { name: /^Go to the latest/ });
const leftToScroll = (page: Page) => conversationLog(page).evaluate((log) => {
  const scroller = log.parentElement!;
  return Math.round(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight);
});

async function scrollBack(page: Page) {
  await conversationLog(page).hover({ position: { x: 40, y: 40 }, force: true });
  await page.mouse.wheel(0, -1500);
  await expect.poll(() => leftToScroll(page)).toBeGreaterThan(1000);
}

for (const [device, viewport] of [["a PC", { width: 1280, height: 800 }], ["a phone", phoneScreen]] as const) {
  test(`on ${device}, reading back shows a button to the latest, which says when a reply arrives below`, async ({ page, installation }) => {
    const served = await serveConversation(page, longConversation);
    await openApplication(page, installation);
    await openShellAsClaudeCode(page, "state=idle");
    await page.setViewportSize(viewport);
    await showChatAlone(page);
    await expect.poll(() => leftToScroll(page)).toBe(0);
    await expect(toTheEnd(page)).toHaveCount(0);

    await scrollBack(page);
    await expect(toTheEnd(page)).toHaveAccessibleName("Go to the latest");
    const button = (await toTheEnd(page).boundingBox())!;
    // 測った大きさには、描く位置による端数（44.00006 など）が付くことがある。
    expect([button.width, button.height].map(Math.round)).toEqual([44, 44]);
    const field = (await page.getByRole("textbox", { name: "Text to send to Claude Code" }).boundingBox())!;
    expect(button.y + button.height).toBeLessThan(field.y);

    // 下に返事が届いても、読んでいる所は動かない。ボタンが知らせる。
    const place = await conversationLog(page).evaluate((log) => log.parentElement!.scrollTop);
    served.replace([...longConversation, reply("a99", "e2e も通りました。")]);
    await expect(toTheEnd(page)).toHaveAccessibleName("Go to the latest (new reply)");
    expect(await conversationLog(page).evaluate((log) => log.parentElement!.scrollTop)).toBe(place);

    await toTheEnd(page).click();
    await expect.poll(() => leftToScroll(page)).toBe(0);
    await expect(conversationLog(page).getByText("e2e も通りました。")).toBeInViewport();
    await expect(toTheEnd(page)).toHaveCount(0);
  });
}

const shortConversation = longConversation.slice(0, 6);
// 終わりが見えるようになっても、いちばん上まで戻っていると位置は変わらず、スクロールは起きない。
const waysToShowTheEnd = [
  { name: "a short conversation replaces the one being read", first: longConversation, showTheEnd: async (_page: Page, served: ServedConversation) => { served.replace([prompt("n1", "新しい依頼"), reply("n2", "はい。")]); } },
  { name: "the phone's keyboard closes and the whole conversation fits", first: shortConversation, showTheEnd: (page: Page) => page.setViewportSize(phoneScreen) },
];
for (const { name, first, showTheEnd } of waysToShowTheEnd) {
  test(`the button to the latest goes away once ${name}`, async ({ page, installation }) => {
    const served = await serveConversation(page, first);
    await openApplication(page, installation);
    await openShellAsClaudeCode(page, "state=idle");
    await page.setViewportSize({ width: phoneScreen.width, height: phoneScreen.height / 2 });
    await showChatAlone(page);
    await expect.poll(() => leftToScroll(page)).toBe(0);
    await conversationLog(page).hover({ position: { x: 40, y: 40 }, force: true });
    await page.mouse.wheel(0, -10_000);
    await expect.poll(() => conversationLog(page).evaluate((log) => log.parentElement!.scrollTop)).toBe(0);
    await expect(toTheEnd(page)).toBeVisible();

    await showTheEnd(page, served);
    await expect(toTheEnd(page)).toHaveCount(0);
  });
}

test("the message being read stays in place when earlier messages load after a reply arrived below", async ({ page, installation }) => {
  const earlierConversation = Array.from({ length: 12 }, (_, index) => reply(`e${index}`, `以前の返事 ${index + 1}`));
  let newest: object[] = longConversation;
  let revision = 1;
  let sendEarlier = () => {};
  const earlierSent = new Promise<void>((resolve) => { sendEarlier = resolve; });
  await page.route("**/api/v1/terminal/sessions/*/conversation*", async (route) => {
    if (new URL(route.request().url()).searchParams.has("before")) {
      await earlierSent;
      await route.fulfill({ json: { revision: "earlier", unchanged: false, entries: earlierConversation, queued: [], earlier: false } });
      return;
    }
    await route.fulfill({ json: { revision: `r${revision}`, unchanged: false, entries: newest, queued: [], earlier: true, cursor: "4096" } });
  });
  await openApplication(page, installation);
  await openShellAsClaudeCode(page, "state=idle");
  await showChatAlone(page);
  await expect.poll(() => leftToScroll(page)).toBe(0);
  // いちばん上までさかのぼると、前の発言を読み込み始める。
  await conversationLog(page).hover({ position: { x: 40, y: 40 }, force: true });
  await page.mouse.wheel(0, -10_000);
  await expect.poll(() => conversationLog(page).evaluate((log) => log.parentElement!.scrollTop)).toBe(0);
  const read = conversationLog(page).getByText("依頼 1", { exact: true });
  const readAt = (await read.boundingBox())!.y;

  newest = [...longConversation, reply("a99", "e2e も通りました。")];
  revision += 1;
  await expect(toTheEnd(page)).toHaveAccessibleName("Go to the latest (new reply)");
  sendEarlier();
  await expect(conversationLog(page).getByText("以前の返事 1", { exact: true })).toBeAttached();
  // 描く位置の端数の分は、ずれと数えない。
  expect(Math.abs((await read.boundingBox())!.y - readAt)).toBeLessThan(1);
});

// 隠れているあいだ、チャットは高さ 0 のまま残る。高さ 0 の区画を、終わりが見えているとは数えない。
test("a chat being read back keeps its place and its button after another section was shown", async ({ page, installation }) => {
  await serveConversation(page, longConversation);
  await openApplication(page, installation);
  await openShellAsClaudeCode(page, "state=idle");
  await showChatAlone(page);
  await expect.poll(() => leftToScroll(page)).toBe(0);
  await scrollBack(page);
  // いちばん上ではない位置で読む。
  const place = () => conversationLog(page).evaluate((log) => log.parentElement!.scrollTop);
  const readAt = await place() + 300;
  await page.mouse.wheel(0, 300);
  await expect.poll(place).toBe(readAt);

  await openSection(page, "Home");
  await expect(conversationLog(page)).toBeHidden();
  await openSection(page, "Terminal");

  await expect(toTheEnd(page)).toBeVisible();
  expect(await place()).toBe(readAt);
});

test("while Claude Code waits for a permission, the button to the latest says so to someone reading back", async ({ page, installation }) => {
  await serveConversation(page, [...longConversation, pushCall]);
  await openApplication(page, installation);
  await openShellAsClaudeCode(page, "state=blocked:kind=permission");
  await showChatAlone(page);
  await expect.poll(() => leftToScroll(page)).toBe(0);

  await scrollBack(page);
  await expect(toTheEnd(page)).toHaveAccessibleName("Go to the latest (Needs permission)");
  await toTheEnd(page).click();
  await expect(conversationLog(page).getByText("Allow Bash to run?")).toBeInViewport();
  // 押したボタンは消えるので、フォーカスは打つ場所に移る。
  await expect(page.getByRole("textbox", { name: "Text to send to Claude Code" })).toBeFocused();
});
