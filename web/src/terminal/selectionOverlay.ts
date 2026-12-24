import { alignedRuns, screenCharacters, type ScreenCharacter } from "./cellAlignedRows";
import { createGlyphWidths, type GlyphAdvance } from "./glyphWidths";
import { measureCells, type MeasurableTerminal } from "./metrics";
import type { ScreenPoint } from "./tappedLink";
import { isSoftKeyboardOpen } from "../ui/softKeyboard";
import { unscaledTextSize } from "../ui/systemTextScale";


export const overlayClass = "sshc-select-overlay";

const tapSlopPixels = 8;
const tapHoldMillis = 400;

type OverlayCell = { getChars(): string; getWidth(): number };
type OverlayBuffer = {
  readonly viewportY: number;
  getLine(index: number): { getCell(x: number, cell?: OverlayCell): OverlayCell | undefined } | undefined;
  // getNullCell は、getCell が中身を書き込んで使い回すセルを返す（xterm.js）。行のマスごとにセルを作らずに済む。
  getNullCell?(): OverlayCell;
};
type OverlayTerminal = MeasurableTerminal & {
  readonly cols: number;
  readonly buffer: { readonly active: OverlayBuffer };
  focus(): void;
  blur(): void;
  onRender(handler: () => void): { dispose(): void };
};
export function selectionHeldIn(node: HTMLElement): boolean {
  const selection = node.ownerDocument.getSelection();
  if (selection === null || selection.isCollapsed) return false;
  return node.contains(selection.anchorNode);
}

// Focusable is what a tap types into: the terminal, or the phone's text box under it.
export type Focusable = { focus(): void; blur(): void };

// tapAt は、指が触れたときの画面で、タップだったときにすることを決めて返す。返した関数は、指を離してタップだったと
// 分かったときに呼び、リンクを開いたなど自分で扱ったら true を返す（そのタップでは、ターミナルにフォーカスしてキーボードを
// 上げない）。全画面のプログラムが答えを書いている最中は、指を離すまでのあいだにも行が動く。離したときの画面で
// 探すと、押した字とは別の行の字になる。
// typingTarget is where a tap types, the terminal unless it says otherwise.
// stoppedScrolling は、指が、払ったあとの惰性で動いていた行に触れて止めたかである。止めるために触れた指は、タップ
// として扱わない。扱うと、スクロールを止めるたびにキーボードが上がり、打っている行ならカーソルも動く。
// tapOpensKeyboard が false なら、閉じているキーボードをタップでは開かない（キーバーのボタンでだけ開く設定）。リンクを
// 開くことと、カーソルを動かすことはタップでも行う。開いているキーボードは、今までどおり打つ先へフォーカスを移す。
export function attachSelectionOverlay(
  container: HTMLElement,
  view: OverlayTerminal,
  { tapAt, typingTarget, stoppedScrolling, tapOpensKeyboard = true }: {
    tapAt?: ((point: ScreenPoint) => () => boolean) | undefined;
    typingTarget?: (() => Focusable) | undefined;
    stoppedScrolling?: (() => boolean) | undefined;
    tapOpensKeyboard?: boolean;
  } = {},
): () => void {
  const overlay = container.ownerDocument.createElement("pre");
  overlay.className = `${overlayClass} absolute m-0 select-text overflow-hidden whitespace-pre text-transparent`;
  overlay.setAttribute("aria-hidden", "true");
  overlay.dir = "ltr";
  overlay.style.zIndex = "6";
  container.appendChild(overlay);

  let laidOut = "";
  // heldAtPaint is whether the last paint left the text as it was because a selection held it.
  let heldAtPaint = false;
  const glyphWidths = createGlyphWidths(overlay);
  // fingersDown は、画面に触れている指の数である。指が触れた要素には、指を離すまでタッチのイベントが届き続ける。
  // その要素（字の間隔をそろえた span）を書き直しで外すと、そのあとの指の動きが container に届かず、スクロールも
  // タップも途中で止まる。触れているあいだは書き直さず、離したら書く（fillWaiting）。
  let fingersDown = 0;
  let fillWaiting = false;
  // filledRows は、最後に層へ書いた行と字の幅である。カーソルの点滅のような、字の変わらない描き直しでは書かない。
  let filledRows = "";

  // fill は、画面の行を層に書く。字ごとに、画面でその字が占めるマスの幅になるよう字の間隔を足し引きする
  // （cellAlignedRows.ts）。層の地の間隔は、空白（1マス）に要る間隔にする。ASCII のように地の間隔でよい字は、要素を
  // 作らずに文字のまま並べ、要素（span）は日本語の字や罫線のような、幅の違う字だけにする。fontSpacing は、字の幅を
  // はかれないとき（jsdom）の層の間隔である。
  const fill = ({ cellWidth, font, fontSpacing }: { cellWidth: number | null; font: string; fontSpacing: string }) => {
    if (fingersDown > 0) {
      fillWaiting = true;
      return;
    }
    fillWaiting = false;
    const buffer = view.buffer.active;
    const reusable = buffer.getNullCell?.();
    const rows: ScreenCharacter[][] = [];
    for (let row = 0; row < view.rows; row += 1) rows.push(screenCharacters(buffer.getLine(buffer.viewportY + row), view.cols, reusable));
    const shown = `${cellWidth} ${font} ${fontSpacing}\n${rows.map((characters) => characters.map(({ chars }) => chars).join("")).join("\n")}`;
    if (shown === filledRows) return;
    filledRows = shown;
    const advance: GlyphAdvance =
      cellWidth === null ? () => undefined : glyphWidths.advanceFor([" ", ...rows.flatMap((characters) => characters.map(({ chars }) => chars))], font);
    const aligned = (characters: readonly ScreenCharacter[]) => alignedRuns(characters, { cellWidth: cellWidth ?? 0, advance });
    const layerSpacing = aligned([{ chars: " ", cells: 1 }])[0]?.letterSpacing ?? null;
    overlay.style.letterSpacing = layerSpacing === null ? fontSpacing : `${layerSpacing}px`;
    const document = overlay.ownerDocument;
    const nodes: Node[] = [];
    let text = "";
    rows.forEach((characters, row) => {
      if (row > 0) text += "\n";
      for (const run of aligned(characters)) {
        if (run.letterSpacing === null || run.letterSpacing === layerSpacing) {
          text += run.text;
          continue;
        }
        if (text !== "") nodes.push(document.createTextNode(text));
        text = "";
        const spaced = document.createElement("span");
        spaced.style.letterSpacing = `${run.letterSpacing}px`;
        spaced.textContent = run.text;
        nodes.push(spaced);
      }
    });
    if (text !== "") nodes.push(document.createTextNode(text));
    overlay.replaceChildren(...nodes);
  };

  const paint = () => {
    if (view.rows <= 0 || view.cols <= 0) return;

    const cells = measureCells(view);
    const base = container.getBoundingClientRect();

    // The font is part of the layout: the rows' letter spacing changes once the font has loaded and the cells were
    // measured again, without the screen moving, and the layer's text must keep lying over the drawn text.
    const shape =
      cells === null
        ? laidOut
        : `${cells.rect.left - base.left} ${cells.rect.top - base.top} ${cells.rect.width} ${cells.rect.height} ` +
          `${cells.font.family} ${cells.font.size} ${cells.font.weight} ${cells.font.letterSpacing}`;
    const relaidOut = shape !== laidOut;

    const held = selectionHeldIn(overlay);
    heldAtPaint = held && !relaidOut;
    if (relaidOut && held) overlay.ownerDocument.getSelection()?.removeAllRanges();

    if (cells !== null && relaidOut) {
      laidOut = shape;
      overlay.style.left = `${cells.rect.left - base.left}px`;
      overlay.style.top = `${cells.rect.top - base.top}px`;
      overlay.style.width = `${cells.rect.width}px`;
      overlay.style.height = `${cells.rect.height}px`;
      overlay.style.lineHeight = unscaledTextSize(`${cells.cellHeight}px`);
      overlay.style.fontFamily = cells.font.family;
      overlay.style.fontSize = unscaledTextSize(cells.font.size);
      overlay.style.fontWeight = cells.font.weight;
      overlay.style.fontKerning = "none";
    }

    if (relaidOut || !held) {
      fill(cells === null
        ? { cellWidth: null, font: "", fontSpacing: overlay.style.letterSpacing }
        : {
            cellWidth: cells.rect.width / view.cols,
            font: `${cells.font.family} ${cells.font.size} ${cells.font.weight}`,
            fontSpacing: cells.font.letterSpacing,
          });
    }
  };

  let touchedAt = 0;
  let touchedX = 0;
  let touchedY = 0;
  let dragged = false;
  let touching = false;
  let beganWithSelection = false;
  // tapAction は、今の指がタップだったときにすること（tapAt が指の触れたときに決めたもの）である。
  let tapAction: (() => boolean) | null = null;
  // fingersOn は、ターミナルの中に触れている指の数である。キーバーなど、ほかの所に置いたままの指は数えない。
  // 合成したイベントには touches が無いことがあり、そのときは触れている指は無い。
  const fingersOn = (event: TouchEvent) =>
    [...(event.touches ?? [])].filter((finger) => finger.target instanceof Node && container.contains(finger.target)).length;
  const countFingers = (event: TouchEvent) => {
    fingersDown = fingersOn(event);
    if (fingersDown === 0 && fillWaiting) paint();
  };
  const began = (event: TouchEvent) => {
    fingersDown = fingersOn(event);
    const finger = event.touches[0];
    touching = event.touches.length === 1 && finger !== undefined;
    touchedAt = Date.now();
    touchedX = finger?.clientX ?? 0;
    touchedY = finger?.clientY ?? 0;
    dragged = false;
    beganWithSelection = selectionHeldIn(overlay);
    tapAction = touching ? (tapAt?.({ clientX: touchedX, clientY: touchedY }) ?? null) : null;
  };
  const markDraggedIfMoved = (finger: Pick<Touch, "clientX" | "clientY"> | undefined) => {
    if (finger !== undefined && Math.hypot((finger.clientX ?? 0) - touchedX, finger.clientY - touchedY) > tapSlopPixels) dragged = true;
  };
  const moved = (event: TouchEvent) => {
    if (event.touches.length !== 1) touching = false;
    markDraggedIfMoved(event.touches[0]);
  };
  const ended = (event: TouchEvent) => {
    // A quick flick can end before any of its moves reach the page; where the finger left says it moved all the same.
    markDraggedIfMoved(event.changedTouches?.[0]);
    const tapped = touching && !dragged && Date.now() - touchedAt < tapHoldMillis && stoppedScrolling?.() !== true;
    touching = false;
    if (!tapped) return;
    // Dismissing text selection is an action of its own. A second deliberate
    // tap enters typing, rather than bringing up the IME while clearing handles.
    if (beganWithSelection || selectionHeldIn(overlay)) {
      overlay.ownerDocument.getSelection()?.removeAllRanges();
      paint();
      return;
    }
    if (tapAction?.() === true) return;
    if (!tapOpensKeyboard && !isSoftKeyboardOpen()) return;
    // Android may keep the textarea focused after Back hides the IME. Refocus
    // only after a deliberate tap so that tapping can reopen that keyboard.
    const target = typingTarget?.() ?? view;
    target.blur();
    target.focus();
  };
  const cancelled = () => { touching = false; };
  // A selection also ends without a tap here (Android's Back, the Copy of its bar): the next long press must not
  // pick from the text kept while it was held, should the screen stay still until then.
  const selectionChanged = () => {
    if (heldAtPaint && !selectionHeldIn(overlay)) paint();
  };
  // 字体の読み込みが済むと、字体の名前は同じまま字の幅が変わる。読み込む前に代わりの字体ではかった幅を捨てて、
  // 書き直す。
  const fonts = container.ownerDocument.fonts as FontFaceSet | undefined;
  const fontsLoaded = () => {
    glyphWidths.forget();
    filledRows = "";
    paint();
  };
  const swallowCompatMouse = (event: MouseEvent) => event.preventDefault();
  container.addEventListener("touchstart", began, { passive: true });
  container.addEventListener("touchmove", moved, { passive: true });
  // 指の数は、タップを扱う前に数え直す。待っていた書き直しを先に済ませる。
  container.addEventListener("touchend", countFingers, { passive: true });
  container.addEventListener("touchcancel", countFingers, { passive: true });
  container.addEventListener("touchend", ended, { passive: true });
  container.addEventListener("touchcancel", cancelled, { passive: true });
  container.addEventListener("mousedown", swallowCompatMouse);
  container.ownerDocument.addEventListener("selectionchange", selectionChanged);
  fonts?.addEventListener("loadingdone", fontsLoaded);

  const render = view.onRender(paint);
  paint();

  return () => {
    render.dispose();
    container.removeEventListener("touchstart", began);
    container.removeEventListener("touchmove", moved);
    container.removeEventListener("touchend", countFingers);
    container.removeEventListener("touchcancel", countFingers);
    container.removeEventListener("touchend", ended);
    container.removeEventListener("touchcancel", cancelled);
    container.removeEventListener("mousedown", swallowCompatMouse);
    container.ownerDocument.removeEventListener("selectionchange", selectionChanged);
    fonts?.removeEventListener("loadingdone", fontsLoaded);
    overlay.remove();
  };
}
