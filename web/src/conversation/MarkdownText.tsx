import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { MarkdownCodeBlock } from "./MarkdownCodeBlock";
import { tableCellWidthClass } from "./tableCellWidth";

// 返事の中で小さく出すもの（行内コード、表）の大きさは、チャットの見た目（conversationLook.ts）が板に置く CSS 変数で
// 決める。返事の文の大きさを選ぶと、これも比例して変わる。コードブロック（MarkdownCodeBlock）だけは別の変数で、スマホ
// でも小さいままにする。
const smallText = "text-(length:--conversation-small-text-size)";

// 見た目はテーマのトークンで決める。見出しは会話の中の小見出しなので、発言の文字より少しだけ強くする。
const components: Components = {
  p: ({ children }) => <p>{children}</p>,
  h1: ({ children }) => <p className="pt-1 font-semibold">{children}</p>,
  h2: ({ children }) => <p className="pt-1 font-semibold">{children}</p>,
  h3: ({ children }) => <p className="pt-1 font-semibold">{children}</p>,
  h4: ({ children }) => <p className="font-semibold">{children}</p>,
  ul: ({ children }) => <ul className="list-disc space-y-(--conversation-list-item-gap) pl-5">{children}</ul>,
  // チェックリストの項目は、「・」の代わりに、その場所へチェックボックスを置く。番号の付いた一覧では番号を残す。
  li: ({ className, children }) => <li className={className?.includes("task-list-item") ? "[ul>&]:list-none" : undefined}>{children}</li>,
  // すぐ後ろの空白と合わせて、文の始まりがほかの項目とそろう幅にする。番号の付いた項目では、番号の後ろに置く（空行の
  // ある一覧では、項目の中の段落に入る）。
  input: ({ checked }) => <input type="checkbox" checked={checked} disabled className="-ml-5 mr-0.5 size-3.5 align-[-0.125em] [ol>li>&]:ml-0 [ol>li>p>&]:ml-0" />,
  // 番号の付いた一覧は、コードブロックや段落で区切られると、別の一覧になる。続きの番号は start で届く。
  ol: ({ start, children }) => <ol start={start} className="list-decimal space-y-(--conversation-list-item-gap) pl-5">{children}</ol>,
  a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer" className="text-accent underline">{children}</a>,
  blockquote: ({ children }) => <blockquote className="border-l-2 border-line pl-3 text-ink-muted">{children}</blockquote>,
  pre: ({ node }) => node === undefined ? null : <MarkdownCodeBlock block={node} />,
  // 文の中の code には地と枠を付け、さし色にして、文と見分ける（コードブロックは pre が描く）。どの字のあいだでも
  // 折り返す（break-all）。長いパスを丸ごと次の行へ送ると、前の行の終わりが空くためである。
  code: ({ children }) => <code className={`break-all rounded-sm border border-control-line bg-code-bg px-1 py-px font-mono ${smallText} text-accent`}>{children}</code>,
  // 表の行は、text-xs と同じ字の 4/3 倍（12px で 16px）。
  table: ({ children }) => <div className="overflow-x-auto"><table className={`border-collapse ${smallText} leading-[calc(4/3)]`}>{children}</table></div>,
  // 列の寄せ（:---: など）は、style で届く。
  th: ({ node, style, children }) => <th style={style} className={`border border-line px-2 py-1 text-left font-semibold ${tableCellWidthClass(node)}`}>{children}</th>,
  td: ({ node, style, children }) => <td style={style} className={`border border-line px-2 py-1 align-top ${tableCellWidthClass(node)}`}>{children}</td>,
  hr: () => <hr className="border-line" />,
  // 記録の中の画像の場所は、Claude Code が動くマシンのものである。ブラウザからは読めないので、名前だけを出す。
  img: ({ alt }) => <span className="text-ink-muted">{alt}</span>,
};

// MarkdownText は、Claude の発言（Markdown）を描く。HTML はそのまま文字として出る。
export default function MarkdownText({ text }: { text: string }) {
  return <Markdown remarkPlugins={[remarkGfm]} components={components}>{text}</Markdown>;
}
