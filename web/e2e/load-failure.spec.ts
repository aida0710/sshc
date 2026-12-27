import type { Page } from "@playwright/test";
import { expect, openApplication, openSection, test } from "./support/environment";

// 画面の部品（/assets/ の JavaScript と CSS）を読み込めなかったときに、画面が白いままにも、全部がエラーの画面にもならないことを
// 確かめる。マシンのネットワークの構成が変わると（VPN の接続、Wi-Fi の切り替え）、ブラウザは読み込みを途中で打ち切る。

// failFirstRequest は、pattern に合う部品のはじめの要求だけを、届かなかったものとして断る。
async function failFirstRequest(page: Page, pattern: string): Promise<{ refused: () => boolean }> {
  let failed = false;
  await page.route(pattern, (route) => {
    if (failed) return route.continue();
    failed = true;
    return route.abort("connectionfailed");
  });
  return { refused: () => failed };
}

// arrivalPollingMs は、部品が届いたかを見る間隔である。CSS を待つあいだはブラウザが描画しないので、既定の、描画に合わせた
// 見方では進まない。
const arrivalPollingMs = 20;

// everyScriptArrived は、index.html が読み込む JavaScript が全部届くまで待つ。
async function everyScriptArrived(page: Page) {
  await page.waitForFunction(() => {
    const scripts = [...document.querySelectorAll<HTMLLinkElement | HTMLScriptElement>('link[rel="modulepreload"], script[type="module"]')];
    const arrived = new Set(performance.getEntriesByType("resource").map((entry) => entry.name));
    return document.readyState !== "loading" && scripts.every((script) => arrived.has("href" in script ? script.href : script.src));
  }, undefined, { polling: arrivalPollingMs });
}

// neededToStart は、main.tsx が始めに読み込む部品の1つである。どのファイルに分かれるかは組み立てが決めるので、React の
// ように、いつも始めに要り、名前の変わらないものにする。
const neededToStart = "**/assets/react-dom-*.js";
const startupStyle = "**/assets/index-*.css";
const startFailure = (page: Page) => page.getByRole("heading", { name: "sshc could not be loaded", exact: true });
const notLoaded = (page: Page) => page.getByText("This screen could not be loaded.", { exact: true });
const reloadPage = (page: Page) => page.getByRole("button", { name: "Reload page", exact: true });

test("起動に要る部品を1度読み込めなくても、読み込み直して、サインイン用のURLのまま開ける", async ({ page, installation }) => {
  const part = await failFirstRequest(page, neededToStart);
  await openApplication(page, installation);
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  // 部品の名前が組み立てと合わなくなると、何も断らないまま通ってしまう。
  expect(part.refused()).toBe(true);
});

for (const [part, pattern] of [["起動に要る部品", neededToStart], ["見た目の指定（CSS）", startupStyle]] as const) {
  test(`読み込み直しても${part}を読み込めなければ、文を出し、再読み込みで開ける`, async ({ page, installation }) => {
    await page.route(pattern, (route) => route.abort("connectionfailed"));
    await page.goto(installation.url);
    await expect(startFailure(page)).toBeVisible();
    await page.unroute(pattern);
    await page.getByRole("button", { name: /^Reload/ }).click();
    await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
    await expect(startFailure(page)).toHaveCount(0);
  });
}

test("見た目の指定（CSS）を1度読み込めなくても、読み込み直して、いつもの見た目になる", async ({ page, installation }) => {
  await failFirstRequest(page, startupStyle);
  await page.goto(installation.url);
  await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--color-canvas"))).not.toBe("");
});

test("見た目の指定（CSS）だけが、ほかの部品より遅れて読み込めなくても、サインイン用のURLを使い切らずに読み込み直して開ける", async ({ page, installation }) => {
  let failed = false;
  await page.route(startupStyle, async (route) => {
    if (failed) return route.continue();
    failed = true;
    await everyScriptArrived(page);
    return route.abort("connectionfailed");
  });
  await page.goto(installation.url);
  await expect(page.getByLabel("Master password", { exact: true })).toBeVisible();
});

test("ページの部品を読み込めなければ、そのページの場所だけに文を出し、ほかのページは使え、再読み込みで開ける", async ({ page, installation }) => {
  await openApplication(page, installation);
  // 開いた画面は、ほかのページの部品を裏で先に読む。もう届いていることも、これから頼むこともあるので、回数では断らず、
  // 解除するまで断って、ページを開き直す。
  const connectionsPage = "**/assets/ConnectionsPage-*.js";
  await page.route(connectionsPage, (route) => route.abort("connectionfailed"));
  await page.goto(new URL("/connections", page.url()).href);
  await expect(notLoaded(page)).toBeVisible();

  await openSection(page, "Home");
  await expect(page.getByRole("region", { name: "Home", exact: true })).toBeVisible();
  await openSection(page, "Connections");
  await expect(notLoaded(page)).toBeVisible();

  await page.unroute(connectionsPage);
  await reloadPage(page).click();
  await expect(page.getByRole("button", { name: "Add connection", exact: true })).toBeVisible();
});
