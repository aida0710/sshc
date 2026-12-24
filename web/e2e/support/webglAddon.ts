import type { Page } from "@playwright/test";

// holdWebglAddon は、WebGL の描き方の読み込みを、返した関数を呼ぶまで止める。アプリを入れて最初に開いたときのように、
// 読み込みがシェルの最初の出力より遅いマシンを、時間に頼らずに作る。
export async function holdWebglAddon(page: Page): Promise<() => void> {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/addon-webgl-[^/]*\.js$/u, async (route) => {
    await released;
    await route.continue();
  });
  return release;
}
