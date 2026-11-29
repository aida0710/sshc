import type * as monaco from "monaco-editor/editor/editor.api.js";
import type { ColorScheme } from "../theme/theme";
import { fontStack } from "../ui/monospaceFonts";

// 3つの Monaco のエディタ（ファイルの編集の MonacoEditor、設定の欄の MonacoCodeField、差分の MonacoDiffEditor）が
// 同じに見えるための設定である。エディタごとに書くと、片方だけ直して見た目がそろわなくなるので、ここに1つ置く。

// editorFontSize は、ファイルを開くエディタ（編集と差分）のフォントサイズ（px）で、ターミナルの既定にそろえる。
// 設定の欄は、置かれた画面の文字に合わせて自分で決める。
export const editorFontSize = 13;

// monacoTheme は、画面の明暗に合う Monaco の組み込みのテーマの名前である。
export function monacoTheme(scheme: ColorScheme): "vs" | "vs-dark" {
  return scheme === "dark" ? "vs-dark" : "vs";
}

// editorLookOptions は、どのエディタも出さない表示（ミニマップ、最後の行のあとの空き）と、文字の種類である。文字は
// 同梱のフォントのあとに、ターミナルと同じ代わりを並べる。Windows では、同梱のフォントを読み込む間も、ブラウザの
// 既定の等幅ではなく Cascadia Mono か Consolas にする。
export const editorLookOptions = {
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  fontFamily: fontStack("jetbrains-mono"),
} satisfies monaco.editor.IEditorOptions;
