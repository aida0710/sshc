import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";
import { IconButton } from "../ui/IconButton";
import { useClipboardCopy } from "../ui/useClipboardCopy";
import { DiffLines } from "./DiffLines";
import { markdownNodeText, type MarkdownElement } from "./markdownNodeText";

// isDiff は、コードブロックの言語が差分（```diff）と書かれているかである。言語の無いものは、行の初めの「-」が箇条書きや
// 引数のこともあるので、差分と推測しない。
function isDiff(block: MarkdownElement): boolean {
  return block.children.some((child) => child.type === "element" && Array.isArray(child.properties.className) && child.properties.className.includes("language-diff"));
}

// MarkdownCodeBlock は、返事の中のコードブロックである。コードの色は、差分の足す行と消す行だけに付ける。［コピー］は
// コードに重ねず、右の列に置く。重ねると、長い行の終わりが隠れるためである。
export function MarkdownCodeBlock({ block }: { block: MarkdownElement }) {
  const t = useTranslate();
  // Markdown は、囲みの最後の行の改行を文に含める。コピーしたコマンドが貼り付けただけで動かないよう除く。
  const code = markdownNodeText(block).replace(/\n$/, "");
  const { state, copy } = useClipboardCopy(code);
  const outcome = state === "copied" ? t("copy.done") : state === "failed" ? t("copy.refused") : "";
  return (
    <div className="flex items-start rounded-md bg-code-bg text-code-fg">
      {/* コードブロックの行は、字の 1.5 倍（12px で 18px）。 */}
      <pre className="min-w-0 flex-1 self-center overflow-auto p-2 font-mono text-(length:--conversation-code-block-text-size) leading-normal">
        <code>{isDiff(block) ? <DiffLines text={code} /> : code}</code>
      </pre>
      <IconButton label={outcome === "" ? t("copy.button", { label: t("copy.code") }) : outcome} size="toolbar" tone="faint" className="m-0.5 mobile-layout:m-0" onClick={copy}>
        <Icon name={state === "copied" ? "check" : state === "failed" ? "warning" : "copy"} className="size-3.5" />
      </IconButton>
      {/* 名前が変わっただけでは読み上げられないので、結果を別に知らせる。 */}
      <span aria-live="polite" className="sr-only">{outcome}</span>
    </div>
  );
}
