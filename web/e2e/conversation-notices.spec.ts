import { expect, type Page } from "@playwright/test";
import { prompt, reply, serveConversation, showChatAlone } from "./support/claudeCodeConversation";
import { playTerminal } from "./support/engineTerminal";
import { openApplication, openSection, test, type Installation } from "./support/environment";

// チャットだけを出しているあいだ、チャットはターミナルの上に重なる。ユーザーに尋ねるカードが、その後ろに隠れないことを
// 確かめる。

const pc = { width: 1280, height: 800 };
const phone = { width: 412, height: 842 };

const idle = { app: "claude-code", state: "idle", version: 1, changedAt: "2026-12-23T00:00:00Z" };
const waitingForPermission = { ...idle, state: "blocked", kind: "permission", version: 2 };
const pushCall = {
  id: "t1", kind: "tool",
  tool: { name: "Bash", summary: "git push origin fix/sort-order", detail: "", detailKind: "plain", output: "", state: "pending" },
};
const shortConversation = [prompt("u1", "並び順を直して、pushしてください。"), reply("a1", "直しました。pushします。")];
const longConversation = Array.from({ length: 24 }, (_, index) => [
  prompt(`u${index}`, `依頼 ${index + 1}`),
  reply(`a${index}`, `返事 ${index + 1}\n\n並び順を決めている場所を読み、フォルダを先に並べるように直しました。`),
]).flat();

const savePassword = "Save this password to the Vault for this connection?";
const hostKeyQuestion = { alias: "pelican", hostName: "192.0.2.10", keyType: "ssh-ed25519", fingerprint: "SHA256:ZncdGvxXvUJOYNkbZuT4Ew+KkguCa24nYGfahfgoh+E" };

const conversationLog = (page: Page) => page.getByRole("log", { name: "Conversation with Claude Code" });
const chatField = (page: Page) => page.getByRole("textbox", { name: "Text to send to Claude Code" });
const noticesButton = (page: Page) => page.getByRole("button", { name: "Notices", exact: true });

// openChat は、Claude Code が動いている SSH のセッションを開き、チャットだけの表示にする。返す関数で、セッションの状態を
// 変える。
async function openChat(page: Page, installation: Installation, { viewport, entries, state = {} }: {
  viewport: { width: number; height: number };
  entries: readonly object[];
  state?: Record<string, unknown>;
}): Promise<(change: Record<string, unknown>) => void> {
  const session: Record<string, unknown> = { programStatus: idle, ...state };
  await page.setViewportSize(viewport);
  await playTerminal(page, "$ claude\r\n", session);
  await serveConversation(page, entries);
  await openApplication(page, installation);
  if (viewport === phone) {
    await page.getByRole("button", { name: "Navigation", exact: true }).first().click();
    await page.getByRole("button", { name: /^pelican/ }).first().click();
  } else {
    await openSection(page, "Terminal");
  }
  await showChatAlone(page);
  await expect(conversationLog(page)).toBeVisible();
  return (change) => Object.assign(session, change);
}

async function capture(page: Page, name: string) {
  const directory = process.env.SSHC_VISUAL_DIR;
  if (directory !== undefined) await page.screenshot({ path: `${directory}/${name}.png` });
}

// expectApart は、2つの要素が画面の上で重なっていないことを確かめる。
async function expectApart(upper: ReturnType<Page["locator"]>, lower: ReturnType<Page["locator"]>) {
  const [above, below] = [await upper.boundingBox(), await lower.boundingBox()];
  if (above === null || below === null) throw new Error("both have to be drawn");
  expect(above.y + above.height).toBeLessThanOrEqual(below.y);
}

for (const [device, viewport] of [["pc", pc], ["phone", phone]] as const) {
  test(`on a ${device}, the question about a typed password is answered over the chat, clear of the permission card and the text field`, async ({ page, installation }) => {
    const change = await openChat(page, installation, { viewport, entries: [...shortConversation, pushCall], state: { programStatus: waitingForPermission } });
    const deny = conversationLog(page).getByRole("button", { name: "Deny", exact: true });
    await expect(deny).toBeVisible();

    change({ passwordSaveQuestion: true });
    if (viewport === phone) await noticesButton(page).click();
    const card = page.getByRole("region", { name: savePassword });
    await expect(card).toBeAttached();
    await capture(page, `password-${device}`);

    // 押せるのは、上に何も重なっていないときだけである。
    await card.getByRole("button", { name: "Save", exact: true }).click({ trial: true });
    await expectApart(card, conversationLog(page).getByText("並び順を直して"));
    await expectApart(card, deny);
    await expectApart(card, chatField(page));

    const answered = page.waitForRequest("**/password-save");
    await card.getByRole("button", { name: "Don't save", exact: true }).click();
    expect((await answered).postDataJSON()).toEqual({ save: false });
    change({ passwordSaveQuestion: false });
    await expect(card).toHaveCount(0);
    if (viewport === pc) await expect(chatField(page)).toBeFocused();
  });

  test(`on a ${device}, the notification question and the previous program are over the chat, and the host key question over the terminal`, async ({ page, installation }) => {
    // 通知を許可するかを、まだ決めていないブラウザにする。
    await page.addInitScript(() => {
      class UndecidedNotification extends EventTarget {
        static permission = "default";
        static requestPermission = async () => "default";
      }
      Object.assign(window, { Notification: UndecidedNotification });
    });
    const change = await openChat(page, installation, { viewport, entries: longConversation });
    const shownOver = async (title: string, button: string, name: string) => {
      if (viewport === phone && await noticesButton(page).getAttribute("aria-expanded") !== "true") await noticesButton(page).click();
      const card = page.getByRole("region", { name: title });
      await expect(card).toBeAttached();
      await capture(page, `${name}-${device}`);
      await card.getByRole("button", { name: button, exact: true }).click({ trial: true });
      return card;
    };

    await expectApart(await shownOver("Get notified when a program is waiting?", "Enable notifications", "notification"), chatField(page));
    change({ resume: { program: "Claude Code", command: "claude --resume 0f0e0d0c-1111-2222-3333-444455556666" } });
    await expectApart(await shownOver("Claude Code was running in the previous shell", "Continue where it left off", "resume"), chatField(page));
    // つなぎ直しているあいだは会話を読めないので、チャットは出ない。
    change({ state: "reconnecting", hostKeyQuestion });
    await shownOver("Check the host key of pelican", "Connect", "host-key");
    await expect(conversationLog(page)).toHaveCount(0);
  });

  test(`on a ${device}, a question over the chat leaves the end of the conversation above the text field, and the place being read where it was`, async ({ page, installation }) => {
    const change = await openChat(page, installation, { viewport, entries: longConversation });
    const last = conversationLog(page).getByText("返事 24", { exact: true });
    const card = page.getByRole("region", { name: savePassword });
    const toggle = async (shown: boolean) => {
      change({ passwordSaveQuestion: shown });
      if (shown && viewport === phone) await noticesButton(page).click();
      await expect(card).toHaveCount(shown ? 1 : 0);
    };

    await toggle(true);
    await expectApart(last, chatField(page));
    await toggle(false);

    await conversationLog(page).hover({ position: { x: 40, y: 40 }, force: true });
    await page.mouse.wheel(0, -900);
    await expect(page.getByRole("button", { name: /^Go to the latest/ })).toBeVisible();
    // 画面の中ほどにある発言は、カードが出ても消えても動かない。
    const read = await conversationLog(page).evaluateHandle((log) => [...log.children].find((block) => block.getBoundingClientRect().top > window.innerHeight / 2)!);
    const place = () => read.evaluate((block) => Math.round(block.getBoundingClientRect().top));
    const before = await place();
    await toggle(true);
    await expect.poll(place).toBe(before);
    await toggle(false);
    await expect.poll(place).toBe(before);
  });
}

test("on a phone, the quick commands open over the chat", async ({ page, installation }) => {
  await openChat(page, installation, { viewport: phone, entries: longConversation });
  await page.getByRole("button", { name: "More terminal actions" }).click();
  await page.getByRole("menuitem", { name: "Quick Commands" }).click();
  const panel = page.getByRole("dialog", { name: "Quick Commands" });
  await expect(panel).toBeAttached();
  await capture(page, "quick-commands-phone");
  await panel.getByRole("button", { name: "Close Quick Commands" }).click();
  await expect(panel).toHaveCount(0);
});
