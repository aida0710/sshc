// watchRowsMotion は、画面の行が動いて描かれているかを、最後に行が動いた時刻から答える。払ったあとの惰性で
// 動いている行に触れた指は、行を止める指で、タップではない（touchScroll.ts の stoppedScrolling）。ところが、行を
// 動かせない所（全画面のプログラムの端など）でも惰性はホイールを送り続けるので、惰性が続いているかだけでは、
// 止まって見える行を押した指までタップにしない。

// 行が最後に動いてからこの時間がたてば、止まって見える。払ったあとの遅い惰性でも、行は数フレームごとに動く。
const stillAfterMs = 250;

type RenderedTerminal = {
  readonly rows: number;
  onRender(listener: (range: { start: number; end: number }) => void): { dispose(): void };
};

export type RowsMotion = {
  // moved は、行を1行の途中までずらして描いたことを伝える（xterm.js は描き直さない）。
  moved(): void;
  // moving は、行が今動いて描かれているかである。
  moving(): boolean;
  dispose(): void;
};

export function watchRowsMotion(view: RenderedTerminal, now: () => number = () => performance.now()): RowsMotion {
  let movedAt = Number.NEGATIVE_INFINITY;
  // スクロールすると、画面の行をまとめて描き直す。カーソルの点滅や、回る印の書き換えは1、2行だけである。
  const render = view.onRender(({ start, end }) => {
    if (end - start + 1 >= Math.ceil(view.rows / 2)) movedAt = now();
  });
  return {
    moved: () => {
      movedAt = now();
    },
    moving: () => now() - movedAt < stillAfterMs,
    dispose: () => render.dispose(),
  };
}
