// strokeCarriesOn は、離した指の動きを、動かしていた向きの終わりまで進めるか（ナビゲーションを開き切る、プレビューを次の
// ファイルへ送る、知らせを消す）である。十分に遠くまで動かしたか、短くても速く払ったときに進め、どちらでもなければ
// 元へ戻す。travelled と speed は、動かしていた向きを正とする距離（px）と速さ（px/ミリ秒）。
export function strokeCarriesOn(
  { travelled, speed }: { travelled: number; speed: number },
  { distance, flickSpeed }: { distance: number; flickSpeed: number },
): boolean {
  return travelled > distance || speed > flickSpeed;
}
