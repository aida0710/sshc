// hasArrived は、見た目の指定（CSS）が届いているかを返す。届かなかったものにも sheet はあり、中身を読むと、Chromium では
// 例外になり、Firefox では空である。だから、規則を1つでも読めたことで見分ける。
function hasArrived(style: HTMLLinkElement): boolean {
  try {
    return (style.sheet?.cssRules.length ?? 0) > 0;
  } catch {
    return false;
  }
}

// startupStylesLoaded は、index.html が読み込む CSS が全部届いたら解決する。1つでも届かなければ解決せず、画面は始まらない。
// そのときは startup-recovery.js が、ページを再読み込みするか、読み込めなかったことを出す。待たずに始めると、1度しか使えない
// サインイン用のURLを使ったあとで再読み込みすることになり、入れなくなる。
export async function startupStylesLoaded(page: Document): Promise<void> {
  const missing = [...page.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].filter((style) => !hasArrived(style));
  await Promise.all(missing.map((style) => new Promise((resolve) => {
    style.addEventListener("load", resolve, { once: true });
  })));
}
