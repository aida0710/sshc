import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, openSection, openSettingsPage, test } from "./support/environment";
import { saveEverything } from "./support/saveBar";
import { standardPresetMetadata } from "./support/settings";
import { drawnFontFamily } from "./support/terminal";

// 取得元へ通信しないよう、フォントの API に代わりに答える。ファイルの中身は、同梱のフォントで代える。
const fontFile = readFileSync(join(import.meta.dirname, "../public/fonts/JetBrainsMono-Regular.woff2"));
const bytes = 4_000_000;

type Status = "absent" | "downloading" | "downloaded";

async function stubFonts(page: Page, { downloaded }: { downloaded: boolean }) {
  const status: Record<string, Status> = { "fira-code": downloaded ? "downloaded" : "absent", "noto-sans-jp": downloaded ? "downloaded" : "absent" };
  const requested: string[] = [];
  const listed = () => ({
    fonts: [
      { name: "fira-code", label: "Fira Code", use: "terminal" },
      { name: "noto-sans-jp", label: "Noto Sans JP", use: "interface" },
    ].map((font) => ({
      ...font, bytes, status: status[font.name], receivedBytes: status[font.name] === "downloading" ? bytes / 2 : 0,
      faces: [{ digest: "a".repeat(64), weight: "400 700", italic: false }],
    })),
  });
  await page.route("**/api/v1/fonts", (route) => route.fulfill({ json: listed() }));
  await page.route("**/api/v1/fonts/files/*", (route) => route.fulfill({ body: fontFile, contentType: "font/ttf" }));
  await page.route("**/api/v1/fonts/*/download", async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").at(-2)!;
    requested.push(name);
    status[name] = "downloading";
    await route.fulfill({ status: 202, json: listed() });
  });
  await page.route(/\/api\/v1\/fonts\/[a-z0-9-]+$/u, async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").at(-1)!;
    status[name] = "absent";
    await route.fulfill({ json: listed() });
  });
  return { requested, finish: (name: string) => { status[name] = "downloaded"; } };
}

const interfaceFontFamily = (page: Page) => page.evaluate(() => getComputedStyle(document.body).fontFamily);

test("［Download］を押したフォントだけを取得し、選んで保存すると、画面の字がそのフォントになる", async ({ page, installation }) => {
  const fonts = await stubFonts(page, { downloaded: false });
  await openApplication(page, installation);
  await page.goto(new URL("/settings/appearance", page.url()).href);
  const cards = page.getByRole("radiogroup", { name: "Interface font", exact: true });
  await expect(cards.getByRole("radio", { name: "Noto Sans JP" })).toBeDisabled();
  expect(fonts.requested).toEqual([]);

  await cards.getByRole("button", { name: /^Download Noto Sans JP/u }).click();
  await expect(cards.getByRole("progressbar", { name: "Downloading Noto Sans JP" })).toHaveAttribute("aria-valuenow", "50");
  fonts.finish("noto-sans-jp");
  await expect(cards.getByRole("radio", { name: "Noto Sans JP" })).toBeEnabled();
  expect(fonts.requested).toEqual(["noto-sans-jp"]);

  await cards.getByText("Noto Sans JP", { exact: true }).click();
  expect(await interfaceFontFamily(page)).not.toContain("sshc noto-sans-jp");
  await saveEverything(page);
  await expect.poll(() => interfaceFontFamily(page)).toMatch(/^"sshc noto-sans-jp", /u);
});

test("ダウンロードしたターミナルのフォントを保存すると、読み込み直したあともそのフォントで描く", async ({ page, installation }) => {
  await stubFonts(page, { downloaded: true });
  await openApplication(page, installation);
  await page.goto(new URL("/settings/terminal", page.url()).href);
  await page.getByRole("radiogroup", { name: "Font family", exact: true }).getByText("Fira Code", { exact: true }).click();
  await saveEverything(page);
  await page.reload();
  await openLocalShell(page);

  await expect.poll(() => drawnFontFamily(page)).toMatch(/^"sshc fira-code", /u);
});

test("使っているフォントを削除すると、選択は残り、開いているターミナルも画面もシステムのフォントに戻る", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", standardPresetMetadata({ appearance: { font: "noto-sans-jp" }, terminal: { appearance: { font: "fira-code" } } }));
  const fonts = await stubFonts(page, { downloaded: true });
  await openApplication(page, installation);
  await openLocalShell(page);
  await expect.poll(() => drawnFontFamily(page)).toMatch(/^"sshc fira-code", /u);
  await expect.poll(() => interfaceFontFamily(page)).toMatch(/^"sshc noto-sans-jp", /u);

  // 読み込み直さずに移る。開いたままのターミナルが、登録を外したフォントから切り替わることを確かめるため。
  await openSettingsPage(page, "Terminal");
  const terminalFonts = page.getByRole("radiogroup", { name: "Font family", exact: true });
  await terminalFonts.getByRole("button", { name: "Remove Fira Code" }).click();
  await expect(terminalFonts.getByRole("button", { name: /^Download Fira Code/u })).toBeVisible();
  await expect(terminalFonts.getByRole("radio", { name: "Fira Code" })).toBeChecked();
  await expect(terminalFonts.getByText("Not on the client, so the system font is shown.")).toBeVisible();

  await openSettingsPage(page, "Appearance");
  const interfaceFonts = page.getByRole("radiogroup", { name: "Interface font", exact: true });
  await interfaceFonts.getByRole("button", { name: "Remove Noto Sans JP" }).click();
  await expect(interfaceFonts.getByRole("radio", { name: "Noto Sans JP" })).toBeChecked();
  await expect.poll(() => interfaceFontFamily(page)).not.toContain("sshc noto-sans-jp");

  await openSection(page, "Terminal");
  await expect.poll(() => drawnFontFamily(page)).not.toContain("sshc fira-code");
  expect(fonts.requested).toEqual([]);
});

test("接続ごとのフォントにも、ダウンロードしたフォントを選んで保存できる", async ({ page, installation }) => {
  await installation.write("config", "Host dunlin\n\tHostName 203.0.113.10\n");
  await stubFonts(page, { downloaded: true });
  await openApplication(page, installation);
  await openSection(page, "Connections");
  await page.getByRole("button", { name: "dunlin", exact: true }).click();
  await page.getByRole("tab", { name: "Display & terminal" }).click();
  await page.getByLabel("Terminal font family", { exact: true }).selectOption({ label: "Fira Code" });
  await saveEverything(page);

  await expect.poll(async () => {
    const saved = JSON.parse(await installation.read("sshc/metadata.json").catch(() => "{}")) as { hosts?: { appearance?: { font?: string } }[] };
    return saved.hosts?.map((host) => host.appearance?.font);
  }).toEqual(["fira-code"]);
});

test("設定だけが届いていてフォントがこのマシンに無ければ、取得せずにシステムのフォントで描く", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", standardPresetMetadata({ appearance: { font: "noto-sans-jp" }, terminal: { appearance: { font: "fira-code" } } }));
  const fonts = await stubFonts(page, { downloaded: false });
  await openApplication(page, installation);
  await openLocalShell(page);

  await expect.poll(() => drawnFontFamily(page)).not.toBe("");
  expect(await drawnFontFamily(page)).not.toContain("sshc fira-code");
  expect(await interfaceFontFamily(page)).not.toContain("sshc noto-sans-jp");
  await page.goto(new URL("/settings/terminal", page.url()).href);
  const cards = page.getByRole("radiogroup", { name: "Font family", exact: true });
  await expect(cards.getByRole("radio", { name: "Fira Code" })).toBeChecked();
  await expect(cards.getByText("Not on the client, so the system font is shown.")).toBeVisible();
  expect(fonts.requested).toEqual([]);
});

test("このマシンにあるフォントを選んであれば、ターミナルをそのフォントで描く", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { appearance: { font: "fira-code" } } }));
  await stubFonts(page, { downloaded: true });
  await openApplication(page, installation);
  await openLocalShell(page);

  await expect.poll(() => drawnFontFamily(page)).toMatch(/^"sshc fira-code", /u);
});

test("スマホで一番下のフォントを選んでも、設定の画面は消えずに残る", async ({ page, installation }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await stubFonts(page, { downloaded: true });
  await openApplication(page, installation);
  await page.goto(new URL("/settings/terminal", page.url()).href);
  const card = page.getByRole("radiogroup", { name: "Font family", exact: true }).getByText("Fira Code", { exact: true });
  await card.click();
  await expect(card).toBeInViewport();
});
