import type { Page } from "@playwright/test";
import { expect, openApplication, test } from "./support/environment";

// 説明を、欄からこれだけ離して置く（px。FieldRow の gap-y-1.5）。
const detailGapPx = 6;

// 行の名前が2行になることのある幅。
const desktop = { width: 1280, height: 800 };

async function openSettingsPage(page: Page, name: string) {
  await page.goto(new URL(`/settings/${name}`, page.url()).href);
  await expect(page.locator("[data-field-row]").first()).toBeVisible();
}

// describedRows は、説明のある行ごとに、名前の行数、欄の下の端から説明までの距離、欄と説明の左の端の差を返す。
function describedRows(page: Page): Promise<{ name: string; nameLines: number; gap: number; indent: number }[]> {
  return page.locator("[data-field-row]").evaluateAll((rows) => rows.flatMap((row) => {
    const described = row.querySelector("[aria-describedby]");
    const hint = described === null ? null : document.getElementById(described.getAttribute("aria-describedby")!.split(" ")[0]!);
    const [name, control] = row.firstElementChild!.children;
    if (hint === null || !row.contains(hint) || control!.contains(hint)) return [];
    const range = document.createRange();
    range.selectNodeContents(name!);
    const nameTops = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
    const controlBottom = Math.max(...[...control!.children].map((part) => part.getBoundingClientRect().bottom));
    const place = hint.getBoundingClientRect();
    return [{
      name: name!.textContent ?? "",
      nameLines: nameTops.size,
      gap: Math.round(place.top - controlBottom),
      indent: Math.round(place.left - control!.getBoundingClientRect().left),
    }];
  }));
}

test("設定の行の名前が2行になっても、説明は欄のすぐ下に、1行の行と同じ間隔で出る", async ({ page, installation }) => {
  await page.setViewportSize(desktop);
  await openApplication(page, installation);
  // 2行になる名前は、日本語の表示にある。
  await page.evaluate(() => localStorage.setItem("sshc.language", "ja"));
  await openSettingsPage(page, "sessions");
  const sessions = await describedRows(page);
  expect(sessions.some((row) => row.nameLines === 2), "名前が2行の行が無いと、間隔を確かめられない").toBe(true);
  // Appearance には、既定に戻すボタンの無い行もある。
  await openSettingsPage(page, "appearance");

  for (const row of [...sessions, ...await describedRows(page)]) {
    expect({ gap: row.gap, indent: row.indent }, row.name).toEqual({ gap: detailGapPx, indent: 0 });
  }
});

test("選択肢を並べた欄は、行の幅まで伸びず、選択肢の幅で終わる", async ({ page, installation }) => {
  await page.setViewportSize(desktop);
  await openApplication(page, installation);
  await openSettingsPage(page, "appearance");

  for (const name of ["Remote session frame colour", "Shown during a remote session"]) {
    const choices = page.getByRole("group", { name, exact: true });
    const unused = await choices.evaluate((strip) => strip.getBoundingClientRect().right - strip.lastElementChild!.getBoundingClientRect().right);
    expect(unused, name).toBeLessThan(6);
  }
});
