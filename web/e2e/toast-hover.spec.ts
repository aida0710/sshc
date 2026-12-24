import { expect, openApplication, test } from "./support/environment";

// 短い知らせ（トースト）は、読める長さだけ出て消える。マウスを載せているあいだは消えないことを確かめる。

// longerThanToastStaysMs は、知らせが出ている長さ（2.5秒、ui/ExpiringToast.tsx の toastVisibleMs）より長い待ち。
const longerThanToastStaysMs = 3_500;

test("短い知らせは、マウスを載せているあいだ消えず、離すと消える", async ({ page, installation }) => {
  await openApplication(page, installation);
  const navigation = page.getByRole("navigation", { name: "Primary" });
  await navigation.getByRole("button", { name: "Workspace actions for Main" }).click();
  // 既定のワークスペースは削除できず、押すと理由を知らせる。押せない項目（aria-disabled）として出ているので、
  // 押せるようになるのを待たずに押す。
  await page.getByRole("menuitem", { name: "Delete workspace" }).click({ force: true });
  const notice = page.getByText("Built-in workspaces cannot be deleted.", { exact: true });
  await expect(notice).toBeVisible();

  // 知らせはポインタの操作を受けない（下の物を押せる）ので、要素ではなく位置へマウスを動かす。
  const frame = (await notice.boundingBox())!;
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
  await page.waitForTimeout(longerThanToastStaysMs);
  await expect(notice).toBeVisible();

  await page.mouse.move(frame.x - 40, frame.y - 40);
  await expect(notice).toBeHidden();
});
