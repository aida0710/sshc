import type { Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { standardPresetMetadata } from "./support/settings";
import { surfaceBackgroundImage, terminalKeyboard, viewportBackground } from "./support/terminal";

// プログラムが塗った背景色を、ターミナルの余白と PC のヘッダーにも使う（terminal/programBackground.ts）。

// 代替画面に入って地を #102030 で塗り、上の端に ready-42 と書いて、Enter を待ってから出る。Vim などが起動して
// 終わるときの形である。字のマスも同じ地なので、待っているあいだの画面は塗った1色のままになる。打った行には
// ready-42 が無いので、画面に出たらプログラムが描いたと分かる。塗るのは行ごとの消去（EL）で、Vim も同じく行ごとに
// 塗る。画面の消去（ED 2）は、何も書かれていない画面では xterm.js が何もしない（scrollOnEraseInDisplay）ので使わない。
const paintedFullScreen = "printf '\\033[?1049h\\033[48;2;16;32;48m'; for row in $(seq 1 $(tput lines)); do printf '\\033[%d;1H\\033[K' \"$row\"; done; printf '\\033[H%s' \"ready-$((40+2))\"; read; printf '\\033[0m\\033[?1049l'";
const programDrawn = "ready-42";
const painted = "rgb(16, 32, 48)";

const screen = (page: Page) => page.getByRole("region", { name: /^Terminal for / });
const header = (page: Page) => page.locator(".sshc-terminal-header");
const headerTitle = (page: Page) => header(page).locator("p").first().locator("span[title]");

async function run(page: Page, line: string) {
  await terminalKeyboard(page).focus();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}

async function openShell(page: Page, installation: Parameters<typeof openApplication>[1]) {
  await openApplication(page, installation);
  await openLocalShell(page);
  await expect(screen(page)).toContainText(/[$#%>]/, { timeout: 20_000 });
}

test("colours the padding and the header with what a full-screen program paints, and gives them back when it quits", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "the program is a bash line here");
  await openShell(page, installation);
  const ownGround = await header(page).evaluate((element) => getComputedStyle(element).backgroundColor);

  await run(page, paintedFullScreen);
  await expect(screen(page)).toContainText(programDrawn);
  // 余白の地は、xterm.js の viewport が描く。
  await expect.poll(() => viewportBackground(page)).toBe(painted);
  await expect(header(page)).toHaveCSS("background-color", painted);
  // 暗い地の上の字は白にする。
  await expect(headerTitle(page)).toHaveCSS("color", "rgb(255, 255, 255)");

  await page.keyboard.press("Enter");
  await expect(page.locator("[data-terminal-host][data-program-background]")).toHaveCount(0);
  await expect(header(page)).toHaveCSS("background-color", ownGround);
});

test("takes a background colour the program sets until it resets it, with dark text on a light one", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "the program is a bash line here");
  await openShell(page, installation);

  await run(page, "printf '\\033]11;#fdf6e3\\007'");
  await expect.poll(() => viewportBackground(page)).toBe("rgb(253, 246, 227)");
  await expect(header(page)).toHaveCSS("background-color", "rgb(253, 246, 227)");
  await expect(headerTitle(page)).not.toHaveCSS("color", "rgb(255, 255, 255)");

  await run(page, "printf '\\033]111\\007'");
  await expect(page.locator("[data-terminal-host][data-program-background]")).toHaveCount(0);
});

// 色を付けたまま改行で送ると、送り出された行は端まで青になる。read のあいだ、上と下の端の行は青い。
const blueOutput = "printf '\\033[44m'; seq 1 200; printf 'end-%s' \"$((40+2))\"; read; printf '\\033[0m'";
const blueOutputDrawn = "end-42";

test("leaves a normal screen full of one-colour output alone unless set to always", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "the program is a bash line here");
  await openShell(page, installation);
  await run(page, blueOutput);
  await expect(screen(page)).toContainText(blueOutputDrawn);
  // 自動は、全画面のプログラムだけを見る。
  await expect(page.locator("[data-terminal-host][data-program-background]")).toHaveCount(0);
  await page.keyboard.press("Enter");
});

test("fills from one-colour edges on the normal screen when set to always", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "the program is a bash line here");
  await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { programBackground: "always" } }));
  await openShell(page, installation);
  await run(page, blueOutput);
  await expect(page.locator("[data-terminal-host][data-program-background]")).toHaveCount(1);
  await page.keyboard.press("Enter");
});

test("changes nothing with the setting off", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "the program is a bash line here");
  await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { programBackground: "off" } }));
  await openShell(page, installation);
  await run(page, paintedFullScreen);
  await expect(screen(page)).toContainText(programDrawn);
  await expect(page.locator("[data-terminal-host][data-program-background]")).toHaveCount(0);
  await page.keyboard.press("Enter");
});

test("colours only the padding when the header is set not to follow", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "the program is a bash line here");
  await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { programBackgroundHeader: false } }));
  await openShell(page, installation);
  const ownGround = await header(page).evaluate((element) => getComputedStyle(element).backgroundColor);
  await run(page, paintedFullScreen);
  // 余白の地は、xterm.js の viewport が描く。
  await expect.poll(() => viewportBackground(page)).toBe(painted);
  await expect(header(page)).toHaveCSS("background-color", ownGround);
  await page.keyboard.press("Enter");
});

test("paints over the background image while a full-screen program fills the screen, and shows the image again after", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "the program is a bash line here");
  await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { appearance: { background: "terminal-wall.gif" } } }));
  // 1px の GIF。画像の中身ではなく、余白に画像が出ているかを見る。
  await page.route("**/api/v1/terminal/backgrounds/terminal-wall.gif", async (route) => {
    await route.fulfill({ body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"), contentType: "image/gif" });
  });
  await openShell(page, installation);
  await expect.poll(() => surfaceBackgroundImage(page)).toContain("url(");

  await run(page, paintedFullScreen);
  await expect(screen(page)).toContainText(programDrawn);
  await expect.poll(() => surfaceBackgroundImage(page)).toBe("none");
  await expect.poll(() => viewportBackground(page)).toBe(painted);

  await page.keyboard.press("Enter");
  await expect.poll(() => surfaceBackgroundImage(page)).toContain("url(");
});

test("leaves a full-screen program alone that only puts bars of one colour at the top and bottom", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "the program is a bash line here");
  await openShell(page, installation);
  // 上と下の行だけを同じ色で端まで塗り、間は塗らない（ncdu のような形）。
  const bars = "printf '\\033[?1049h\\033[48;2;16;32;48m\\033[1;1H\\033[K%s\\033[%d;1H\\033[K\\033[0m' \"bars-$((40+2))\" \"$(tput lines)\"; read; printf '\\033[?1049l'";
  await run(page, bars);
  await expect(screen(page)).toContainText("bars-42");
  await expect(page.locator("[data-terminal-host][data-program-background]")).toHaveCount(0);
  await page.keyboard.press("Enter");
});
