import type { Page } from "@playwright/test";
import { choicesThatDoNotFit, collectAcrossWidths, setScreenWidth, type WidthRange } from "./support/choiceFit";
import { expect, openApplication, test, type Installation } from "./support/environment";
import { metadataSchemaVersion } from "./support/settings";

type Language = "en" | "ja";

const labels = {
  en: { add: "Add connection", name: "Connection name", host: "Host name or IP address", password: "Connection password", create: "Create connection", display: "Display & terminal" },
  ja: { add: "接続先を追加", name: "接続名", host: "ホスト名またはIPアドレス", password: "接続パスワード", create: "接続先を作成", display: "表示とターミナル" },
} as const;

// 測る画面の幅の範囲。スマホの組み方は字が大きいので、タブレットの幅まで測る。項目名を欄の上に置いても、編集画面が
// いちばん長い選択肢より狭い幅は測らない。PC のウィンドウの 768〜884px は一覧の右の編集画面が 146〜262px（要る幅は
// 263px）、タブレットの 600〜616px とスマホの 320〜336px は編集画面が 288〜304px（要る幅は 306px）しか無い。
const screens: readonly { name: string; touch: boolean; widthRanges: readonly WidthRange[] }[] = [
  { name: "スマホとPC", touch: false, widthRanges: [{ from: 360, to: 760, step: 8 }, { from: 888, to: 1440, step: 8 }] },
  { name: "タブレット", touch: true, widthRanges: [{ from: 624, to: 1016, step: 8 }] },
];

// writePreferences は、画面の言語と、VPN のプロファイルを1つ置く。プロファイルがあると、経由する接続先と VPN の2つの欄が
// 横に並び、選択欄がいちばん狭くなる。
async function writePreferences(installation: Installation, language: Language): Promise<void> {
  await installation.write("sshc/metadata.json", JSON.stringify({
    schemaVersion: metadataSchemaVersion,
    settings: { language },
    presets: [{ id: "default" }],
    vpnProfiles: [{ id: "a".repeat(32), name: "office-vpn", backend: "wireguard", wireguard: { servers: ["vpn.example.jp"] } }],
  }));
}

function passwordChoices(page: Page) {
  return page.locator('select:visible:has(option[value="dedicated_password"])');
}

function totpChoices(page: Page) {
  return page.locator('select:visible:has(option[value="saved_totp"])');
}

for (const { name, touch, widthRanges } of screens) for (const language of ["en", "ja"] as const) test.describe(`${name}（${language}）`, () => {
  test.use({ isMobile: touch, hasTouch: touch, viewport: { width: 1440, height: 900 } });

  test("画面の幅を変えても、接続先の作成と編集の選択欄は、どの選択肢を選んでも字が欄に収まる", async ({ page, installation }) => {
    const label = labels[language];
    await openApplication(page, installation);
    await writePreferences(installation, language);
    const found: string[] = [];
    const measure = async () => {
      for (const range of widthRanges) found.push(...await collectAcrossWidths(page, range, () => choicesThatDoNotFit(page)));
    };

    await page.goto(new URL("/connections", page.url()).href);
    await page.getByRole("button", { name: label.add, exact: true }).first().click();
    await expect(passwordChoices(page)).toHaveCount(1);
    await measure();

    // 専用のパスワードを割り当てた接続先の編集では、選択肢の文が作るときと違う。
    await page.getByLabel(label.name, { exact: true }).fill("mirage");
    await page.getByLabel(label.host, { exact: true }).fill("203.0.113.30");
    await passwordChoices(page).selectOption("dedicated_password");
    await page.getByRole("textbox", { name: label.password, exact: true }).fill("mirage password");
    await page.getByRole("button", { name: label.create, exact: true }).click();
    await expect(page.getByRole("heading", { name: "mirage", exact: true })).toBeVisible();
    await expect(passwordChoices(page).locator('option[value="remove"]')).toHaveCount(1);
    // 保存済みのものを選ぶ欄は、1つも無いとき、日本語でいちばん長い選択肢（「Vaultに保存済みTOTPがありません」）を出す。
    await passwordChoices(page).selectOption("saved_password");
    await totpChoices(page).selectOption("saved_totp");
    await measure();

    await page.getByRole("tab", { name: label.display, exact: true }).click();
    await expect(page.locator('select:visible:has(option[value="shift_jis"])')).toHaveCount(1);
    await measure();

    expect(found).toEqual([]);
  });
});

test("接続先の編集の項目名は、欄が狭くなる画面では欄の上に、1280pxのPCでは欄の左に出る", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/connections", page.url()).href);
  await page.getByRole("button", { name: "bastion", exact: true }).click();
  const row = page.locator("[data-field-row]").filter({ has: passwordChoices(page) });
  const placeOfName = async (width: number) => {
    await setScreenWidth(page, width);
    const name = await row.getByText("Password", { exact: true }).boundingBox();
    const field = await passwordChoices(page).boundingBox();
    if (name === null || field === null) throw new Error("the password row is not drawn");
    return name.x + name.width <= field.x ? "left" : name.y + name.height <= field.y ? "above" : "overlapping";
  };

  expect(await placeOfName(440)).toBe("above");
  expect(await placeOfName(1280)).toBe("left");
});
