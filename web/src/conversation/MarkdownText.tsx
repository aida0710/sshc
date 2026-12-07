import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

// 返事の中で小さく出すもの（行内コード、表、コードブロック）の大きさは、チャットの見た目（conversationLook.ts）が
// 板に置く CSS 変数で決める。返事の文の大きさを選ぶと、これも比例して変わる。コードブロックだけは別の変数で、
// スマホでも小さいままにする。
const smallText = "text-(length:--conversation-small-text-size)";
// コードブロックの行は、字の 1.5 倍（12px で 18px）。
const codeBlock = "overflow-auto rounded-md bg-code-bg p-2 font-mono text-(length:--conversation-code-block-text-size) leading-normal text-code-fg";

// 見た目はテーマのトークンで決める。見出しは会話の中の小見出しなので、発言の文字より少しだけ強くする。
const components: Components = {
  p: ({ children }) => <p>{children}</p>,
  h1: ({ children }) => <p className="pt-1 font-semibold">{children}</p>,
  h2: ({ children }) => <p className="pt-1 font-semibold">{children}</p>,
  h3: ({ children }) => <p className="pt-1 font-semibold">{children}</p>,
  h4: ({ children }) => <p className="font-semibold">{children}</p>,
  ul: ({ children }) => <ul className="list-disc space-y-(--conversation-list-item-gap) pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal space-y-(--conversation-list-item-gap) pl-5">{children}</ol>,
  a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer" className="text-accent underline">{children}</a>,
  blockquote: ({ children }) => <blockquote className="border-l-2 border-line pl-3 text-ink-muted">{children}</blockquote>,
  pre: ({ children }) => <pre className={codeBlock}>{children}</pre>,
  // pre の中の code は、pre の見た目を受け継ぐ。文の中の code だけに地と枠を付け、さし色にして、文と見分ける。文の中の code は、どの字のあいだでも
  // 折り返す（break-all）。長いパスを丸ごと次の行へ送ると、前の行の終わりが空くためである。pre の中は折り返さない
  // （white-space: pre）ので変わらない。
  code: ({ className, children }) => className === undefined
    ? <code className={`break-all rounded-sm border border-control-line bg-code-bg px-1 py-px font-mono ${smallText} text-accent [pre_&]:border-0 [pre_&]:bg-transparent [pre_&]:p-0 [pre_&]:text-code-fg`}>{children}</code>
    : <code className={className}>{children}</code>,
  // 表の行は、text-xs と同じ字の 4/3 倍（12px で 16px）。
  table: ({ children }) => <div className="overflow-x-auto"><table className={`border-collapse ${smallText} leading-[calc(4/3)]`}>{children}</table></div>,
  th: ({ children }) => <th className="border border-line px-2 py-1 text-left font-semibold">{children}</th>,
  td: ({ children }) => <td className="border border-line px-2 py-1 align-top">{children}</td>,
  hr: () => <hr className="border-line" />,
  // 記録の中の画像の場所は、Claude Code が動くマシンのものである。ブラウザからは読めないので、名前だけを出す。
  img: ({ alt }) => <span className="text-ink-muted">{alt}</span>,
};

// MarkdownText は、Claude の発言（Markdown）を描く。HTML はそのまま文字として出る。
export default function MarkdownText({ text }: { text: string }) {
  return <Markdown remarkPlugins={[remarkGfm]} components={components}>{text}</Markdown>;
}
