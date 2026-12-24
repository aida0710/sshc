// 画面を始めるのに要る部品（index.html が読み込む JavaScript と CSS）が届かなかったときに、白い画面のままにしない。
// ブラウザは、一度届かなかった部品を、ページを再読み込みするまで取り直さない。部品が届かないと React も動かないので、
// この処理は部品に頼らず、index.html が部品より先に読み込む。
//
// 部品が1つでも届かなければ、画面はまだ始まっていない。JavaScript が届かなければ main.tsx は動かず、CSS が届かなければ
// main.tsx が始めない（web/src/shell/startupStyles.ts）。だから、サインイン用のURLは使われずに残っていて、再読み込みで使える。
(() => {
  const startupParts = 'script[type="module"], link[rel="stylesheet"]';

  // 今の表示がもう再読み込みなら、自動ではくり返さない。種類が分からないブラウザでも、くり返すより文を出すほうを選ぶ。
  function hasReloaded() {
    const [navigation] = performance.getEntriesByType("navigation");
    return navigation === undefined || navigation.type === "reload";
  }

  function showStartupFailure() {
    const failure = document.getElementById("startup-failure").content.cloneNode(true);
    failure.querySelector("button").addEventListener("click", () => window.location.reload());
    document.getElementById("root").replaceWith(failure);
  }

  // reload は URL の # の後ろを残すので、サインイン用のURLのまま読み込み直せる。
  function recover() {
    if (hasReloaded()) showStartupFailure();
    else window.location.reload();
  }

  function noticeFailure(event) {
    if (!(event.target instanceof Element) || !event.target.matches(startupParts)) return;
    // 始まった画面が自分で読み込む部品は、その画面が知らせる（web/src/ui/CodeSuspense.tsx）。
    if (document.getElementById("root")?.hasChildNodes()) return;
    window.removeEventListener("error", noticeFailure, true);
    // ページの続きが届く前に分かったときは、文を出す場所がまだ無い。
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", recover, { once: true });
    else recover();
  }

  // 要素の読み込みの失敗は親へ伝わらないので、capture で受ける。
  window.addEventListener("error", noticeFailure, true);
})();
