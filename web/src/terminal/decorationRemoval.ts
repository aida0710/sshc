import type { Terminal } from "@xterm/xterm";

// xterm.js の中の、装飾（registerDecoration で付けたもの）の一覧。xterm.js の API には無い。
type DecorationList = {
  _array: unknown[];
  delete(decoration: unknown): boolean;
  // values は、溜めてある追加と削除を先に _array に反映してから、写しを返す。
  values(): Iterable<unknown>;
};
type InternalTerminal = { _core?: { _decorationService?: { _decorations?: DecorationList } } };

// xterm.js（6.1.0-beta.336、2026-12 の最新のベータも同じ）は、装飾を行の順に並べた一覧から、消すものを二分探索で探す。
// ところが、消した装飾は行の番号が -1 になったまま、しばらく一覧に残る。先に真ん中のもの（検索の今の一致や、
// プログラムが消した行にあったもの）を消すと、並び順が崩れて、続けて消すものを見つけられない。見つからなかった
// 装飾は、枠は消えても、マスの色が描かれ続け、検索するたびに増える。
//
// removeDecorationsReliably は、二分探索で見つからなかった装飾を、一覧の全体から探して消す。xterm.js が直ると、
// 不具合を示すテスト（decorationRemoval.test.ts）が失敗するので、そのときに外す。
export function removeDecorationsReliably(view: Terminal): void {
  const decorations = (view as unknown as InternalTerminal)._core?._decorationService?._decorations;
  if (decorations === undefined) return;
  const deleteByLine = decorations.delete.bind(decorations);
  decorations.delete = (decoration) => {
    if (deleteByLine(decoration)) return true;
    const registered = [...decorations.values()];
    decorations._array = registered.filter((candidate) => candidate !== decoration);
    return decorations._array.length < registered.length;
  };
}
