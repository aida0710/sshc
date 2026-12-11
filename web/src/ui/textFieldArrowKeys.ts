// keepArrowKeysInTextFields は、文字を打つ欄で、矢印キーがカーソルをそれ以上動かせないときに、そのキーを欄の中で
// 止める。返す関数で止めるのをやめる。
//
// Android のブラウザは、欄が使わなかった矢印キー（ソフトウェアキーボードのカーソルのキーを含む）で、その向きの
// 隣の部品へフォーカスを移す。文末で右を押し続けると、欄の右の送信ボタンへフォーカスが移り、打てなくなる。
export function keepArrowKeysInTextFields(target: Document): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (arrowCannotMoveCaret(event)) event.preventDefault();
  };
  target.addEventListener("keydown", onKeyDown);
  return () => target.removeEventListener("keydown", onKeyDown);
}

// towardsEnd は、矢印キーが、カーソルを文末のほうへ動かすかである。
const towardsEnd: Record<string, boolean> = { ArrowRight: true, ArrowDown: true, ArrowLeft: false, ArrowUp: false };

// arrowCannotMoveCaret は、押したのが、文字を打つ欄の、カーソルをもう動かせない向きの矢印キーかを返す。
// 修飾キーを押した矢印はブラウザのショートカット（Alt+← で戻るなど）なので、数えない。
function arrowCannotMoveCaret(event: KeyboardEvent): boolean {
  const forwards = towardsEnd[event.key];
  if (forwards === undefined || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return false;
  const field = event.target;
  if (!(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement)) return false;
  // 候補の一覧（datalist）を持つ欄は、文末でも、下で一覧を開く。
  if (field instanceof HTMLInputElement && field.list !== null) return false;
  // チェックボックスのように文字を打たない入力欄には、カーソルの位置が無い。
  const { selectionStart, selectionEnd } = field;
  if (selectionStart === null || selectionStart !== selectionEnd) return false;
  return selectionStart === (forwards ? field.value.length : 0);
}
