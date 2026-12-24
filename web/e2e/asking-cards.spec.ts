import { expect, type CDPSession, type Locator, type Page } from "@playwright/test";
import { prompt, reply, serveConversation, showChatAlone } from "./support/claudeCodeConversation";
import { playTerminal } from "./support/engineTerminal";
import { openApplication, openSection, test, type Installation } from "./support/environment";
import { terminalKeyboard } from "./support/terminal";

// 答えなくても作業を続けられる問い（打ち込んだパスワードの保存、通知の許可）のカードが、打っている場所からフォーカスを
// 取らないことを確かめる。答えるまで進めないホスト鍵のカードは terminal-host-key-card.spec.ts が確かめる。

const savePassword = "Save this password to the Vault for this connection?";
const notify = "Get notified when a program is waiting?";
const claudeCodeIdle = { app: "claude-code", state: "idle", version: 1, changedAt: "2026-12-24T00:00:00Z" };
const resume = { program: "Claude Code", command: "claude --continue" };

const chatField = (page: Page) => page.getByRole("textbox", { name: "Text to send to Claude Code" });
const composerField = (page: Page) => page.getByRole("textbox", { name: "Text to send to the terminal" });
const noticesButton = (page: Page) => page.getByRole("button", { name: "Notices", exact: true });
const card = (page: Page, title: string) => page.getByRole("region", { name: title });

type TypingPlace = {
  field: Locator;
  // received は、この場所に届いた文字である。
  received: () => Promise<string>;
  // change は、sshcエンジンが答えるセッションの状態を変える。
  change: (state: Record<string, unknown>) => void;
};

// playUndecidedNotifications は、通知を許可するかをまだ決めていないブラウザにする。
async function playUndecidedNotifications(page: Page) {
  await page.addInitScript(() => {
    class UndecidedNotification extends EventTarget {
      static permission = "default";
      static requestPermission = async () => "default";
    }
    Object.assign(window, { Notification: UndecidedNotification });
  });
}

async function typeInTerminal(page: Page, installation: Installation, state: Record<string, unknown> = {}): Promise<TypingPlace> {
  const session = { ...state };
  const typed = await playTerminal(page, "$ ", session);
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  const field = terminalKeyboard(page).first();
  await field.focus();
  return { field, received: async () => typed(), change: (changed) => Object.assign(session, changed) };
}

async function typeInChat(page: Page, installation: Installation, state: Record<string, unknown> = {}): Promise<TypingPlace> {
  const session = { programStatus: claudeCodeIdle, ...state };
  await playTerminal(page, "$ claude\r\n", session);
  await serveConversation(page, [prompt("u1", "並び順を直してください。"), reply("a1", "直しました。")]);
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await showChatAlone(page);
  const field = chatField(page);
  await field.focus();
  return { field, received: () => field.inputValue(), change: (changed) => Object.assign(session, changed) };
}

async function openOnPhone(page: Page, installation: Installation, state: Record<string, unknown> = {}): Promise<TypingPlace> {
  await page.setViewportSize({ width: 412, height: 842 });
  const session = { ...state };
  await playTerminal(page, "$ ", session);
  await openApplication(page, installation);
  await page.getByRole("button", { name: "Navigation", exact: true }).first().click();
  // 行の名前は、Claude Code が動いていれば Claude Code になる。
  await page.getByRole("button", { name: /^(pelican|Claude Code)/ }).first().click();
  const field = composerField(page);
  return { field, received: () => field.inputValue(), change: (changed) => Object.assign(session, changed) };
}

const pcPlaces = [["the terminal", typeInTerminal], ["the chat", typeInChat]] as const;

for (const [name, typeIn] of pcPlaces) {
  test(`what is typed in ${name} keeps going there while the question about a typed password comes and goes`, async ({ page, installation }) => {
    const place = await typeIn(page, installation);
    await page.keyboard.type("git ");
    place.change({ passwordSaveQuestion: true });
    await expect(card(page, savePassword)).toBeVisible();
    await page.keyboard.type("sta");
    // 別の画面で答えるなどして、カードが触られずに消えても、フォーカスは動かない。
    place.change({ passwordSaveQuestion: false });
    await expect(card(page, savePassword)).toHaveCount(0);
    await page.keyboard.type("tus");
    await expect.poll(place.received).toContain("git status");
    await expect(place.field).toBeFocused();
  });

  test(`what is typed in ${name} keeps going there when the question about notifications appears`, async ({ page, installation }) => {
    await playUndecidedNotifications(page);
    // 通知の問いは、プログラムの状態を受け取っていて、ほかのカードが無くなったときに出る。
    const place = await typeIn(page, installation, { programStatus: claudeCodeIdle, passwordSaveQuestion: true });
    await place.field.focus();
    await page.keyboard.type("git ");
    place.change({ passwordSaveQuestion: false });
    await expect(card(page, notify)).toBeVisible();
    await page.keyboard.type("status");
    await expect.poll(place.received).toContain("git status");
    await expect(place.field).toBeFocused();
  });

  test(`a Japanese word being composed in ${name} is not cut off when a question appears`, async ({ page, installation }) => {
    const place = await typeIn(page, installation);
    const ime = await composeText(page, "にほん");
    const ended = await place.field.evaluateHandle((field) => {
      const compositions = { ended: 0 };
      field.addEventListener("compositionend", () => { compositions.ended += 1; });
      return compositions;
    });
    place.change({ passwordSaveQuestion: true });
    await expect(card(page, savePassword)).toBeVisible();
    expect(await ended.evaluate((compositions) => compositions.ended)).toBe(0);
    await ime.send("Input.insertText", { text: "日本" });
    await expect.poll(place.received).toBe("日本");
  });

  test(`the keyboard reaches the question from ${name}, and what is typed after the answer goes back there`, async ({ page, installation }) => {
    const place = await typeIn(page, installation);
    const answers: unknown[] = [];
    await page.route("**/password-save", async (route) => {
      answers.push(route.request().postDataJSON());
      place.change({ passwordSaveQuestion: false });
      await route.fallback();
    });
    place.change({ passwordSaveQuestion: true });
    await expect(card(page, savePassword)).toBeVisible();
    // ターミナルの Tab はシェルへ届くので、カードと同じ重なりにある検索の帯を通る。
    if (typeIn === typeInTerminal) await page.keyboard.press("Control+F");
    const decline = card(page, savePassword).getByRole("button", { name: "Don't save", exact: true });
    await pressTabUntilFocused(page, decline);
    await page.keyboard.press("Enter");
    await expect.poll(() => answers).toEqual([{ save: false }]);
    await expect(card(page, savePassword)).toHaveCount(0);
    await page.keyboard.type("ls");
    await expect.poll(place.received).toBe("ls");
  });
}

// 検索の一覧の先頭は、カードが出ているかで1つ増減する。選んでいた項目が隣に替わると、Enter で別の操作をしてしまう。
test("the result chosen in the command palette stays chosen while a question comes and goes", async ({ page, installation }) => {
  const place = await typeInTerminal(page, installation);
  const goToNotice = page.getByRole("option", { name: "Go to the notice" });
  const openShell = page.getByRole("option", { name: /Open a local shell/ });
  await page.keyboard.press("Control+K");
  await openShell.hover();
  await page.mouse.move(0, 0);
  await expect(openShell).toHaveAttribute("aria-selected", "true");

  place.change({ passwordSaveQuestion: true });
  await expect(goToNotice).toBeVisible();
  await expect(openShell).toHaveAttribute("aria-selected", "true");

  place.change({ passwordSaveQuestion: false });
  await expect(goToNotice).toHaveCount(0);
  await expect(openShell).toHaveAttribute("aria-selected", "true");
});

test("while a question is shown, the command palette leads from the terminal to it, and the answer leads back", async ({ page, installation }) => {
  const place = await typeInTerminal(page, installation);
  const goToNotice = page.getByRole("option", { name: "Go to the notice" });
  await page.keyboard.press("Control+K");
  await expect(page.getByRole("option").first()).toBeVisible();
  await expect(goToNotice).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(place.field).toBeFocused();

  place.change({ passwordSaveQuestion: true });
  await expect(card(page, savePassword)).toBeVisible();
  await page.keyboard.press("Control+K");
  await expect(goToNotice).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(card(page, savePassword)).toBeFocused();
  await page.route("**/password-save", async (route) => {
    place.change({ passwordSaveQuestion: false });
    await route.fallback();
  });
  await page.keyboard.press("Escape");
  await expect(card(page, savePassword)).toHaveCount(0);
  await page.keyboard.type("ls");
  await expect.poll(place.received).toBe("ls");
});

test("a screen reader is told about the two questions, which nothing else on the screen says", async ({ page, installation }) => {
  await playUndecidedNotifications(page);
  const place = await typeInTerminal(page, installation);
  const announced = (text: string) => page.locator('[aria-live="polite"], [role="status"]').filter({ hasText: text });
  place.change({ programStatus: claudeCodeIdle, passwordSaveQuestion: true });
  await expect(announced(savePassword)).toHaveCount(1);
  place.change({ passwordSaveQuestion: false });
  await expect(announced(notify)).toHaveCount(1);
  await expect(announced(savePassword)).toHaveCount(0);
});

test("beside the terminal, the chat gets the keyboard back when it was typed in before the answer", async ({ page, installation }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const place = await typeInChat(page, installation);
  // ［Switch view］は、チャット、ターミナル、横並びの順に回る。
  const view = page.getByRole("button", { name: /^Switch view/ });
  await view.click();
  await view.click();
  await expect(page.locator('[aria-label^="Switch view (now: Side by side,"]')).toBeVisible();
  for (const [used, other] of [[place.field, terminalKeyboard(page).first()], [terminalKeyboard(page).first(), place.field]] as const) {
    await used.focus();
    place.change({ passwordSaveQuestion: true });
    await expect(card(page, savePassword)).toBeVisible();
    await expect(used).toBeFocused();
    await page.route("**/password-save", async (route) => {
      place.change({ passwordSaveQuestion: false });
      await route.fallback();
    }, { times: 1 });
    await card(page, savePassword).getByRole("button", { name: "Don't save", exact: true }).click();
    await expect(card(page, savePassword)).toHaveCount(0);
    await expect(used).toBeFocused();
    await expect(other).not.toBeFocused();
  }
});

test("on a phone, opening the notices while typing leaves the focus in the text field, also for the previous shell's program", async ({ page, installation }) => {
  const place = await openOnPhone(page, installation, { resume });
  await place.field.click();
  await page.keyboard.type("git ");
  // 押したボタンがフォーカスを受け取らない押し方（スマホのキーバーや Safari）でも、入力欄に残る。
  await noticesButton(page).dispatchEvent("click");
  await expect(page.locator("[data-notice-card]")).toBeVisible();
  await page.keyboard.type("status");
  await expect(place.field).toHaveValue("git status");
});

test("on a phone, a question that arrives does not take the focus from the text field, with the notices closed or open", async ({ page, installation }) => {
  const place = await openOnPhone(page, installation, { resume });
  await place.field.click();
  await page.keyboard.type("git ");
  place.change({ passwordSaveQuestion: true });
  // スマホの知らせは自分からは開かず、ボタンの奥で待つ。
  await noticesButton(page).click();
  await expect(card(page, savePassword)).toBeVisible();
  place.change({ passwordSaveQuestion: false });
  await expect(card(page, savePassword)).toHaveCount(0);

  // 外付けのキーボードなら、知らせを開いたまま入力欄に移って打てる。
  await place.field.focus();
  await page.keyboard.type("sta");
  place.change({ passwordSaveQuestion: true });
  await expect(card(page, savePassword)).toBeVisible();
  await page.keyboard.type("tus");
  await expect(place.field).toHaveValue("git status");

  place.change({ passwordSaveQuestion: false });
  await expect(card(page, savePassword)).toHaveCount(0);
  const ime = await composeText(page, "にほん");
  place.change({ passwordSaveQuestion: true });
  await expect(card(page, savePassword)).toBeVisible();
  await ime.send("Input.insertText", { text: "日本" });
  await expect(place.field).toHaveValue("git status日本");
  await expect(place.field).toBeFocused();
});

test.describe("on a touch phone", () => {
  // タッチの画面では、カードが消えても打つ場所へフォーカスを戻さない。戻すとキーボードが上がる。
  test.use({ hasTouch: true, isMobile: true });

  test("the notices button moves the focus into the question it opens, and an answer moves it on to the next question", async ({ page, installation }) => {
    await playUndecidedNotifications(page);
    const phone = await openOnPhone(page, installation, { programStatus: claudeCodeIdle, passwordSaveQuestion: true });
    await noticesButton(page).tap();
    await expect(card(page, savePassword)).toBeFocused();
    await page.route("**/password-save", async (route) => {
      phone.change({ passwordSaveQuestion: false });
      await route.fallback();
    });
    await card(page, savePassword).getByRole("button", { name: "Don't save", exact: true }).tap();
    await expect(card(page, notify)).toBeFocused();
  });

  test("the question takes the focus also in a browser whose buttons do not take it when tapped", async ({ page, installation }) => {
    await openOnPhone(page, installation, { passwordSaveQuestion: true });
    // Safari は、押したボタンにフォーカスを移さない。click だけを送ると、同じ状態になる。
    await noticesButton(page).dispatchEvent("click");
    await expect(card(page, savePassword)).toBeFocused();
  });
});

// composeText は、日本語入力の変換を始め、text を確定する前の文字として欄に出す。
async function composeText(page: Page, text: string): Promise<CDPSession> {
  const ime = await page.context().newCDPSession(page);
  await ime.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  return ime;
}

// focusStopsToCard は、打つ場所からカードのボタンまでに Tab が止まる所の数の上限である。検索の帯の欄とボタンを足した数より
// 多ければ、カードには届いていない。
const focusStopsToCard = 10;

async function pressTabUntilFocused(page: Page, target: Locator) {
  for (let pressed = 0; pressed < focusStopsToCard; pressed += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}
