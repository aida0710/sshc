import type { IBufferNamespace, IDisposable } from "@xterm/xterm";
import { isSoftKeyboardOpen, isViewportShortened } from "../ui/softKeyboard";
import { measureCells, type MeasurableTerminal } from "./metrics";

// スマホでキーボードを開くと、ターミナルの区画はキーボードの分だけ短くなる。区画に合わせて行を減らすと、シェルの
// 出力の画面でも Claude Code が画面を描き直し、閉じるとまた描き直す。そこで、通常の画面（シェルの出力）のあいだは、
// 画面の箱（host）をキーボードを閉じていたときの高さのまま保ち、カーソルと最後の行が見える所まで上へ滑らせる。
// 行数が変わらないので、プログラムは描き直さない。上へ出た行は区画が切る。
// 全画面のプログラム（代替画面）は、上の行も使うので、今までどおりキーボードの上に収まるよう行を減らす。
// 横向きは、キーボードを開いたときの表示に手を入れないと決めているので（AGENTS.md）、今までどおり行を減らす。

// SlideRows は、滑らせる量を決めるための、画面の箱と行の位置である。高さと位置は px、行は画面の上から数える。
export type SlideRows = {
  // キーボードを閉じていたときの箱の高さ。滑らせているあいだも、箱はこの高さを保つ。
  restingHeight: number;
  // キーボードの上に見えている高さ。
  visibleHeight: number;
  // 行を描く面（.xterm-screen）の上の端の、箱の中での位置。
  screenTop: number;
  cellHeight: number;
  cursorRow: number;
  // 字のある最後の行。字のある行が無ければ -1。
  lastTextRow: number;
};

// keyboardSlideOffset は、箱を上へ滑らせる量である。最後の行まで見せ、収まらないときはカーソルの行を優先する。
// 打っている行がキーボードの裏に隠れると、Android は入力を外してキーボードを閉じる（metrics.ts）。上の端に
// プロンプトがあるような、見えている所に収まる画面は動かさない。
export function keyboardSlideOffset(rows: SlideRows): number {
  const rowTop = (row: number) => rows.screenTop + row * rows.cellHeight;
  const cursorTop = rowTop(rows.cursorRow);
  const cursorBottom = rowTop(rows.cursorRow + 1);
  const lastBottom = rowTop(Math.max(rows.lastTextRow, rows.cursorRow) + 1);
  const shownBottom = Math.max(cursorBottom, Math.min(lastBottom, cursorTop + rows.visibleHeight));
  const farthest = Math.max(0, rows.restingHeight - rows.visibleHeight);
  return Math.min(farthest, Math.max(0, Math.ceil(shownBottom - rows.visibleHeight)));
}

type SlidingTerminal = MeasurableTerminal & {
  readonly buffer: IBufferNamespace;
  onWriteParsed(listener: () => void): IDisposable;
  onCursorMove(listener: () => void): IDisposable;
  onScroll(listener: () => void): IDisposable;
  onResize(listener: () => void): IDisposable;
};

// Resting は、キーボードを閉じていたときの区画と箱の大きさである。
type Resting = {
  width: number;
  regionHeight: number;
  hostHeight: number;
  portrait: boolean;
};

// 滑らせる動きの向き。index.css の .sshc-terminal-dimmable[data-keyboard-slide] が長さと曲線を決める。
type SlideMotion = "rise" | "settle";

// attachKeyboardSlide は、host（ターミナルの箱。区画の中に inset-0 で置く）を、キーボードを開いているあいだ
// 滑らせる。enabled は、指で使うスマホのターミナルかである。
export function attachKeyboardSlide(
  host: HTMLElement,
  view: SlidingTerminal,
  { enabled }: { enabled: () => boolean },
): () => void {
  const region = host.parentElement;
  if (region === null) return () => {};
  let resting: Resting | null = null;
  let sliding = false;
  let shownOffset = 0;
  let frame: number | null = null;

  const measureResting = (): Resting => ({
    width: region.clientWidth,
    regionHeight: region.clientHeight,
    hostHeight: host.offsetHeight,
    // キーボードを開くと表示が横長になることがあるので、向きは閉じているときに決める。
    portrait: window.matchMedia("(orientation: portrait)").matches,
  });

  // fits は、今の区画で滑らせられるか（滑らせ続けられるか）である。始めるのはキーボードが開いたときだけで、
  // 続けるのは、欄からフォーカスが外れても、表示が短いままのあいだである。
  const fits = (from: Resting, keyboardUp: boolean) =>
    enabled() && keyboardUp && from.portrait && view.buffer.active.type === "normal" &&
    region.clientWidth === from.width && region.clientHeight < from.regionHeight;

  const move = (offset: number, animated: boolean) => {
    if (offset === shownOffset) return;
    if (animated) host.dataset.keyboardSlide = (offset > shownOffset ? "rise" : "settle") satisfies SlideMotion;
    // 出力に合わせて動くときは、すぐ動かす。キーボードを開いたときの動きの途中なら、その動きの行き先を変える。
    else if (!translateRunning(host)) delete host.dataset.keyboardSlide;
    shownOffset = offset;
    host.style.translate = offset === 0 ? "" : `0 ${-offset}px`;
  };

  const offsetFor = (from: Resting) => {
    const cells = measureCells(view);
    const buffer = view.buffer.active;
    // スクロールバックをさかのぼって読んでいるあいだは、カーソルも最後の行も画面に無い。読んでいる行を動かさない。
    if (cells === null || buffer.viewportY !== buffer.baseY) return shownOffset;
    return keyboardSlideOffset({
      restingHeight: from.hostHeight,
      // 区画の下の端を、ステータス行など箱の外のものが取っている分は、見えない。
      visibleHeight: region.clientHeight - (from.regionHeight - from.hostHeight),
      screenTop: cells.rect.top - host.getBoundingClientRect().top,
      cellHeight: cells.cellHeight,
      cursorRow: buffer.cursorY,
      lastTextRow: lastTextRow(view),
    });
  };

  const stop = (animated: boolean) => {
    sliding = false;
    host.style.height = "";
    move(0, animated);
  };

  // follow は、区画の大きさ・キーボード・画面の種類・中身が変わったときに、滑らせるかと、その量を決め直す。
  // animated は、キーボードの開閉のように、ユーザーから見て画面が動く理由があるときである。
  const follow = (animated: boolean) => {
    if (region.clientWidth === 0 || region.clientHeight === 0) return;
    if (!sliding) {
      if (!isViewportShortened()) {
        resting = measureResting();
        return;
      }
      if (resting === null || !fits(resting, isSoftKeyboardOpen())) return;
      sliding = true;
      // 箱を閉じていたときの高さに留める。箱の大きさが変わらないので、ターミナルは合わせ直さない（metrics.ts）。
      host.style.height = `${resting.hostHeight}px`;
    } else if (resting === null || !fits(resting, isViewportShortened())) {
      stop(animated);
      return;
    }
    move(offsetFor(resting), animated);
  };

  // 出力が届くたびではなく、1フレームに1回だけ測る。
  const followContent = () => {
    if (!sliding || frame !== null) return;
    frame = window.requestAnimationFrame(() => {
      frame = null;
      follow(false);
    });
  };

  // 区画の大きさの監視は、ターミナルの合わせ直し（observeTerminalSize）より先に箱を留める。どちらも描く前に
  // 走り、合わせ直しは次のフレームで箱の大きさを見直すので、留めた箱では合わせ直さない。
  const resized = new ResizeObserver(() => follow(true));
  resized.observe(region);
  // 欄からフォーカスが外れただけで区画の大きさが変わらないときも、キーボードの印は変わる。
  const keyboard = new MutationObserver(() => follow(true));
  keyboard.observe(document.documentElement, { attributeFilter: ["data-keyboard-open", "data-viewport-shortened"] });
  const listeners = [
    view.buffer.onBufferChange(() => follow(false)),
    view.onWriteParsed(followContent),
    view.onCursorMove(followContent),
    view.onScroll(followContent),
    view.onResize(followContent),
  ];
  follow(false);

  return () => {
    resized.disconnect();
    keyboard.disconnect();
    for (const listener of listeners) listener.dispose();
    if (frame !== null) window.cancelAnimationFrame(frame);
    host.style.height = "";
    host.style.translate = "";
    delete host.dataset.keyboardSlide;
  };
}

// lastTextRow は、今見えている画面のうち、字のある最後の行である。
function lastTextRow(view: SlidingTerminal): number {
  const buffer = view.buffer.active;
  for (let row = view.rows - 1; row >= 0; row -= 1) {
    if ((buffer.getLine(buffer.viewportY + row)?.translateToString(true) ?? "").trim() !== "") return row;
  }
  return -1;
}

// translateRunning は、箱が今、キーボードの開閉の動きの途中かである。
function translateRunning(host: HTMLElement): boolean {
  return host.getAnimations?.().some((animation) => animation instanceof CSSTransition && animation.transitionProperty === "translate") ?? false;
}
