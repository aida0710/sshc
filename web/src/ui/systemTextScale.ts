// Android の WebView は、OS のフォントサイズに合わせて、CSS の font-size と、px で書いた line-height を拡大して描く。
// 部品の幅と高さは変わらず、CSS からは打ち消せない。枠の大きさが決まっている字は、この拡大率で割って大きさを決める。
const systemTextScaleProperty = "--system-text-scale";

// 拡大率を測る字の大きさ（px）。描いた大きさが丸められても、拡大率に効かないほど大きくする。
const probeFontSize = 100;

// publishSystemTextScale は、描かれる字の大きさから拡大率を測り、CSS から読めるように文書の根元に置く。拡大されるのは
// 描く字だけで、canvas で測った字の幅には表れないので、要素の計算値から測る。WebView は OS のフォントサイズを、作られた
// ときにだけ読むので、ページを開いたときに1度測れば足りる。
export function publishSystemTextScale(document: Document): void {
  const probe = document.createElement("span");
  probe.style.cssText = `position:absolute;visibility:hidden;font-size:${probeFontSize}px`;
  document.body.append(probe);
  const drawnFontSize = Number.parseFloat(getComputedStyle(probe).fontSize);
  probe.remove();
  document.documentElement.style.setProperty(systemTextScaleProperty, String(drawnFontSize / probeFontSize));
}

// unscaledTextSize は、size（px の長さ）の字を、OS のフォントサイズによらず size で描かせる、CSS の値である。キャンバスで
// 測ったマスなど、拡大されないものに重ねる字の font-size と line-height に使う。
export function unscaledTextSize(size: string): string {
  return `calc(${size} / var(${systemTextScaleProperty}, 1))`;
}
