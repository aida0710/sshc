import type { Page } from "@playwright/test";

// choicesThatDoNotFit は、画面の選択欄の選択肢のうち、選んだときに欄の中に字が収まらないものを返す。
export async function choicesThatDoNotFit(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const measuring = document.createElement("canvas").getContext("2d")!;
    // 選択肢に合わせて幅を決める欄では、ブラウザの丸めで字の幅と1px未満の差が出る。この差では字は切れない。
    const roundingSlack = 0.5;
    const found: string[] = [];
    for (const select of document.querySelectorAll<HTMLSelectElement>("select")) {
      if (select.getClientRects().length === 0) continue;
      const style = getComputedStyle(select);
      measuring.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      // 右の余白には開く印が入るので、字はその手前までに収める。
      const edges = [style.borderLeftWidth, style.borderRightWidth, style.paddingLeft, style.paddingRight];
      const room = edges.reduce((width, edge) => width - parseFloat(edge), select.getBoundingClientRect().width);
      for (const option of select.options) {
        if (measuring.measureText(option.text).width > room + roundingSlack) found.push(`${window.innerWidth}px ${select.getAttribute("aria-label") ?? ""}: ${option.text}`);
      }
    }
    return found;
  });
}

export type WidthRange = { from: number; to: number; step: number };

// setScreenWidth は、画面の幅を変え、その幅の画面が描かれるまで待つ。画面の作り（スマホか PC か）は、ブラウザが次の
// 描画の前に知らせる matchMedia の変化で替わり、枠の幅で決まる作り（一覧と編集画面を並べるか）は、その描画のあとに
// 替わるので、2回描かれるまで待つ。待たずに測ると、前の幅の作りのまま測ることがある。
export async function setScreenWidth(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.evaluate(() => new Promise<void>((drawn) => requestAnimationFrame(() => requestAnimationFrame(() => drawn()))));
}

// collectAcrossWidths は、画面の幅を range の中で少しずつ変え、それぞれの幅で measure が見つけたものを集める。
export async function collectAcrossWidths(page: Page, { from, to, step }: WidthRange, measure: (width: number) => Promise<string[]>): Promise<string[]> {
  const found: string[] = [];
  for (let width = from; width <= to; width += step) {
    await setScreenWidth(page, width);
    found.push(...await measure(width));
  }
  return found;
}
