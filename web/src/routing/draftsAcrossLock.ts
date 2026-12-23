// Vault をロックすると、開いている画面をすべて閉じる。保存していない下書きのうち、シークレットを含まないものだけを
// このタブのメモリに残し、ロックを解除して同じ画面が開いたときに戻す。ページを読み込み直すと消える。

// UnsavedInput は、開いている画面の1つの、保存していない入力である。
export type UnsavedInput = Readonly<{
  // draft は、ロックのあいだ残す下書きである。残せるものが無ければ null。シークレットを入れてはいけない。
  draft: unknown;
  // leftOut は、draft に入れておらず、ロックすると消える入力である。
  leftOut: InputLeftOut;
}>;

// secrets はパスワードなどの欄の値だけ、changes はそれ以外の変更も消えることを表す。
export type InputLeftOut = "nothing" | "secrets" | "changes";

const unsavedInputs = new Map<string, UnsavedInput>();
const heldDrafts = new Map<string, unknown>();

// reportUnsavedInput は、id の画面の保存していない入力を伝える。null は、保存していない入力が無いことを表す。
export function reportUnsavedInput(id: string, input: UnsavedInput | null): void {
  if (input === null) unsavedInputs.delete(id);
  else unsavedInputs.set(id, input);
}

// holdDraftsForLock は、画面を閉じる前に呼び、残せる下書きを残す。返すのは、残せずに消える入力である。
export function holdDraftsForLock(): InputLeftOut {
  heldDrafts.clear();
  let leftOut: InputLeftOut = "nothing";
  for (const [id, input] of unsavedInputs) {
    if (input.draft !== null) heldDrafts.set(id, input.draft);
    if (input.leftOut === "changes" || leftOut === "nothing") leftOut = input.leftOut;
  }
  return leftOut;
}

export function heldDraft(id: string): unknown {
  return heldDrafts.get(id) ?? null;
}

// releaseHeldDrafts は、残した下書きを捨てる。ロックを解除したあとに別の画面へ移ったら呼ぶ。古い下書きを、あとで
// その画面を開いたときに戻さないためである。
export function releaseHeldDrafts(): void {
  heldDrafts.clear();
}

export function releaseHeldDraft(id: string): void {
  heldDrafts.delete(id);
}
