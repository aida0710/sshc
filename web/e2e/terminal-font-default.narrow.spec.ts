import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { drawnRowFont, drawnRows, screenRect } from "./support/terminal";
import { pressHeight } from "./support/touchTarget";

// スマホのボタンの押せる高さ（index.css の mobile-layout のボタン）。
const touchTargetPx = 44;

test("スマホでピンチで変えた大きさも、［既定にする］で確かめると、プリセットのフォントサイズに保存する", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.getByRole("button", { name: "Navigation", exact: true }).click();
  await openLocalShell(page);
  await expect(drawnRows(page)).toContainText(/[$#%>]/, { timeout: 20_000 });
  const fontSize = async () => Number.parseFloat((await drawnRowFont(page)).fontSize);
  const before = await fontSize();

  // 2本の指を、本物のタッチの出来事で 80px から 120px まで開く。
  const screen = await screenRect(page);
  const middle = { x: screen.x + screen.width / 2, y: screen.y + screen.height / 2 };
  const client = await page.context().newCDPSession(page);
  const fingers = (gap: number) => [{ x: middle.x - gap / 2, y: middle.y, id: 1 }, { x: middle.x + gap / 2, y: middle.y, id: 2 }];
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(80) });
  for (let gap = 90; gap <= 120; gap += 10) {
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(gap) });
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await client.detach();
  const pinched = Math.round(before * 1.5);
  await expect.poll(fontSize).toBe(pinched);

  const tip = page.getByRole("status").filter({ hasText: `${pinched}px` });
  const makeDefault = tip.getByRole("button", { name: "Make default" });
  await expect(makeDefault).toBeVisible();
  // ティップは少し動いて出てくる。止まってから測る（動いているあいだは位置が端数で、測る行の数が変わる）。
  await tip.evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)));
  for (const button of await tip.getByRole("button").all()) expect(await pressHeight(button)).toBeGreaterThanOrEqual(touchTargetPx);
  // ［リセット］と並んでも、ティップは画面の中に収まる。
  const tipBox = await tip.boundingBox();
  expect(tipBox === null ? Number.NaN : tipBox.x).toBeGreaterThanOrEqual(0);

  await makeDefault.tap();
  const dialog = page.getByRole("dialog", { name: `Make ${pinched}px the default?` });
  const saved = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/v1/settings/presets/default" && response.request().method() === "PUT");
  await dialog.getByRole("button", { name: "Make default" }).tap();
  expect((await saved).ok()).toBe(true);
  await expect(dialog).toBeHidden();

  await expect(page.getByRole("status").filter({ hasText: `${pinched}px` })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: `${pinched}px` }).getByRole("button")).toHaveCount(0);
  expect(await fontSize()).toBe(pinched);
  const metadata = JSON.parse(await installation.read("sshc/metadata.json")) as { presets: { id: string; terminal?: { fontSize?: number } }[] };
  expect(metadata.presets[0]).toEqual(expect.objectContaining({ id: "default", terminal: expect.objectContaining({ fontSize: pinched }) }));
});
