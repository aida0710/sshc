import { Component, createRef, type ReactNode } from "react";

// これより小さい位置の変化は、動かさずにそのまま置く。字の高さの丸めで出る1px未満のずれを動きにしない。
const smallestMovePx = 0.5;

type Tops = ReadonlyMap<string, number>;

type FlipMovesProps = {
  // layoutKey は、並びの形（何がどの順にあるか）を表す文字列である。変わった描画のときだけ、位置の動きを付ける。
  // 中身の文だけが変わった描画で、動いている途中の要素を止めないため。
  layoutKey: string;
  reducedMotion: boolean;
  className?: string;
  children: ReactNode;
};

// FlipMoves は、中の data-flip-key を持つ要素が並び替わって位置が変わったとき、前の位置から今の位置へ滑らせる
// （FLIP）。動きの長さと曲線は、要素の translate の transition に CSS で書く（index.css）。
//
// 変わる前の位置は、DOM が書き換わる直前に読む必要がある。関数の部品にはその時点で呼ばれるものが無いので、
// クラスの部品の getSnapshotBeforeUpdate で読む。読むのは見えている位置（動いている途中の移動を含む）なので、
// 動いている途中で並びがまた変わっても、要素は今いる所から次の所へ向かう。
export class FlipMoves extends Component<FlipMovesProps> {
  private readonly frame = createRef<HTMLDivElement>();

  override getSnapshotBeforeUpdate(previous: FlipMovesProps): Tops | null {
    if (previous.layoutKey === this.props.layoutKey || this.props.reducedMotion || this.frame.current === null) return null;
    return shownTops(this.frame.current);
  }

  override componentDidUpdate(_previous: FlipMovesProps, _state: unknown, before: Tops | null): void {
    const frame = this.frame.current;
    if (before === null || frame === null) return;
    for (const element of flipElements(frame)) {
      const from = before.get(element.dataset.flipKey ?? "");
      if (from === undefined) continue;
      const shift = from - layoutTop(frame, element);
      if (Math.abs(shift) >= smallestMovePx) slideFrom(element, shift);
    }
  }

  override render(): ReactNode {
    return <div ref={this.frame} className={`relative ${this.props.className ?? ""}`}>{this.props.children}</div>;
  }
}

function flipElements(frame: HTMLElement): HTMLElement[] {
  return [...frame.querySelectorAll<HTMLElement>("[data-flip-key]")];
}

// shownTops は、要素の見えている上の端の位置を、枠の上の端から測る。移動の途中なら、その途中の位置である。
function shownTops(frame: HTMLElement): Tops {
  const frameTop = frame.getBoundingClientRect().top + frame.clientTop;
  return new Map(flipElements(frame).map((element) => [element.dataset.flipKey ?? "", element.getBoundingClientRect().top - frameTop]));
}

// layoutTop は、移動を除いた、並びの上での上の端の位置である。枠までの offsetTop を足す。
function layoutTop(frame: HTMLElement, element: HTMLElement): number {
  let top = 0;
  let node: HTMLElement | null = element;
  while (node !== null && node !== frame) {
    top += node.offsetTop;
    node = node.offsetParent instanceof HTMLElement ? node.offsetParent : null;
  }
  return top;
}

// slideFrom は、要素を shift だけずらした所に一度置き、CSS の transition でずれを 0 に戻す。間で位置を読み、
// ずらした所を描いたことにする。読まないと、ブラウザは2つの書き換えをまとめ、動きが起きない。
//
// 滑っているあいだは data-flip-moving に向き（up か down）を付ける。すれ違う要素の重なり方を CSS が決める。
function slideFrom(element: HTMLElement, shift: number): void {
  // 滑っている途中で滑り直すときは、前の滑りの終わりを待つのをやめる。取り消された前の滑りの終わりで、新しい滑りの
  // 向きを消さないため。
  stopWaitingForSettle(element);
  element.dataset.flipMoving = shift > 0 ? "up" : "down";
  element.style.transition = "none";
  element.style.translate = `0 ${shift}px`;
  element.getBoundingClientRect();
  element.style.transition = "";
  element.style.translate = "";
  const settle = (event: TransitionEvent) => {
    if (event.target !== element || event.propertyName !== "translate") return;
    delete element.dataset.flipMoving;
    stopWaitingForSettle(element);
  };
  settleListeners.set(element, settle);
  element.addEventListener("transitionend", settle);
  element.addEventListener("transitioncancel", settle);
}

// settleListeners は、滑っている要素の、滑り終わりを待つ聞き手である。
const settleListeners = new WeakMap<HTMLElement, (event: TransitionEvent) => void>();

function stopWaitingForSettle(element: HTMLElement): void {
  const settle = settleListeners.get(element);
  if (settle === undefined) return;
  element.removeEventListener("transitionend", settle);
  element.removeEventListener("transitioncancel", settle);
  settleListeners.delete(element);
}
