import type { Page } from "@playwright/test";

// waitForStillScreen は、画面の動き（トランジションとアニメーション）が終わり、字の読み込みが済むまで待つ。窓の大きさを
// 変えたあとやナビゲーションを閉じたあとに撮る画像が、動いている途中にならないようにする。回り続ける印（読み込み中の
// 輪など）は終わらないので待たない。
export async function waitForStillScreen(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    // 大きさを変えた直後は、動きが次のフレームから始まる。
    await nextFrame();
    await nextFrame();
    await document.fonts.ready;
    const ending = document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.all(ending.map((animation) => animation.finished.catch(() => undefined)));
    await nextFrame();
  });
}
