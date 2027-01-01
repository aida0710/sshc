import { cutOffTexts } from "./support/cutOffText";
import { callEngine } from "./support/engineRequest";
import { expect, openApplication, openSettingsPage, test } from "./support/environment";
import { longConnectionName } from "./support/worstCaseData";

// 確認のダイアログの幅に収まらない長さの、行き先のアドレス。予約済みの .example で終える（.com で終わる見本を includes で比べると、
// CodeQL が URL の検査の漏れと読み違える）。
const longHostName = "node-0001.ap-northeast-1.compute.internal.acme-corporation.production-cluster.example";

// keepsConnecting は、試験のあいだ接続を待ち続ける接続先。セッションは、接続名を名前にしたまま一覧に残る。
function keepsConnecting(alias: string): string {
  return `Host ${alias}\n  HostName ${longHostName}\n  User deploy\n  ProxyCommand sleep 60\n`;
}

test("終わるセッションの一覧は、行き先のアドレスが長くても、どのセッションかを名前で示す", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "the sessions wait on sleep, a POSIX command");
  await installation.write("config", [keepsConnecting("pelican"), keepsConnecting(longConnectionName)].join("\n"));
  await openApplication(page, installation);
  for (const alias of ["pelican", longConnectionName]) {
    await callEngine(page, { method: "POST", path: "/api/v1/terminal/sessions", body: { kind: "ssh", alias, cols: 80, rows: 24 } });
  }
  await openSettingsPage(page, "Open connections");
  const region = page.getByRole("region", { name: "Open connections" });
  await expect(region.getByText("2 open")).toBeVisible();
  await region.getByRole("button", { name: "Close every connection" }).click();
  const list = page.getByRole("dialog").getByRole("list", { name: "Sessions that end" });
  await expect(list.getByRole("listitem")).toHaveCount(2);

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    // 一覧そのものが横にはみ出していれば、その文には全部の行が入る。
    await expect.poll(async () => (await cutOffTexts(list)).filter((text) => text.includes("pelican")), { message: `width ${width}` }).toEqual([]);
    expect((await cutOffTexts(list)).some((text) => text.includes(longHostName)), `width ${width}`).toBe(true);
    const longName = await list.getByText(longConnectionName, { exact: true }).boundingBox();
    const listBox = await list.boundingBox();
    expect(longName!.width, `width ${width}`).toBeGreaterThan(listBox!.width / 3);
  }
});
