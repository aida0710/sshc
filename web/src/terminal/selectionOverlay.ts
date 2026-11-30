import { viewportText, type ViewportBuffer } from "./buffer";
import { measureCells, type MeasurableTerminal } from "./metrics";
import type { ScreenPoint } from "./tappedLink";


export const overlayClass = "sshc-select-overlay";

const tapSlopPixels = 8;
const tapHoldMillis = 400;

type OverlayTerminal = MeasurableTerminal & {
  readonly cols: number;
  readonly buffer: { readonly active: ViewportBuffer };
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
export function attachSelectionOverlay(
  container: HTMLElement,
  view: OverlayTerminal,
  { tapAt, typingTarget, stoppedScrolling }: {
    tapAt?: ((point: ScreenPoint) => () => boolean) | undefined;
    typingTarget?: (() => Focusable) | undefined;
    stoppedScrolling?: (() => boolean) | undefined;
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

    if (relaidOut || !held) {
      overlay.textContent = viewportText(view.buffer.active, view.rows, view.cols);
    }

    if (cells === null || !relaidOut) return;
    laidOut = shape;

    overlay.style.left = `${cells.rect.left - base.left}px`;
    overlay.style.top = `${cells.rect.top - base.top}px`;
    overlay.style.width = `${cells.rect.width}px`;
    overlay.style.height = `${cells.rect.height}px`;
    overlay.style.lineHeight = `${cells.cellHeight}px`;
    overlay.style.fontFamily = cells.font.family;
    overlay.style.fontSize = cells.font.size;
    overlay.style.fontWeight = cells.font.weight;
    overlay.style.letterSpacing = cells.font.letterSpacing;
    overlay.style.fontKerning = "none";
  };

  let touchedAt = 0;
  let touchedX = 0;
  let touchedY = 0;
  let dragged = false;
  let touching = false;
  let beganWithSelection = false;
  // tapAction は、今の指がタップだったときにすること（tapAt が指の触れたときに決めたもの）である。
  let tapAction: (() => boolean) | null = null;
  const began = (event: TouchEvent) => {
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
  const swallowCompatMouse = (event: MouseEvent) => event.preventDefault();
  container.addEventListener("touchstart", began, { passive: true });
  container.addEventListener("touchmove", moved, { passive: true });
  container.addEventListener("touchend", ended, { passive: true });
  container.addEventListener("touchcancel", cancelled, { passive: true });
  container.addEventListener("mousedown", swallowCompatMouse);
  container.ownerDocument.addEventListener("selectionchange", selectionChanged);

  const render = view.onRender(paint);
  paint();

  return () => {
    render.dispose();
    container.removeEventListener("touchstart", began);
    container.removeEventListener("touchmove", moved);
    container.removeEventListener("touchend", ended);
    container.removeEventListener("touchcancel", cancelled);
    container.removeEventListener("mousedown", swallowCompatMouse);
    container.ownerDocument.removeEventListener("selectionchange", selectionChanged);
    overlay.remove();
  };
}
