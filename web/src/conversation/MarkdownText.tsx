import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const codeBlock = "overflow-auto rounded-md bg-code-bg p-2 font-mono text-xs leading-[18px] text-code-fg";

// 見た目はテーマのトークンで決める。見出しは会話の中の小見出しなので、発言の文字より少しだけ強くする。
const components: Components = {
  p: ({ children }) => <p>{children}</p>,
  h1: ({ children }) => <p className="pt-1 font-semibold">{children}</p>,
  h2: ({ children }) => <p className="pt-1 font-semibold">{children}</p>,
  h3: ({ children }) => <p className="pt-1 font-semibold">{children}</p>,
  h4: ({ children }) => <p className="font-semibold">{children}</p>,
  ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
  a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer" className="text-accent underline">{children}</a>,
  blockquote: ({ children }) => <blockquote className="border-l-2 border-line pl-3 text-ink-muted">{children}</blockquote>,
  pre: ({ children }) => <pre className={codeBlock}>{children}</pre>,
  // pre の中の code は、pre の見た目を受け継ぐ。文の中の code だけに地を付ける。文の中の code は、どの字のあいだでも
  // 折り返す（break-all）。長いパスを丸ごと次の行へ送ると、前の行の終わりが空くためである。pre の中は折り返さない
  // （white-space: pre）ので変わらない。
  code: ({ className, children }) => className === undefined
    ? <code className="break-all rounded-sm bg-code-bg px-1 py-px font-mono text-xs text-code-fg [pre_&]:bg-transparent [pre_&]:p-0">{children}</code>
    : <code className={className}>{children}</code>,
  table: ({ children }) => <div className="overflow-x-auto"><table className="border-collapse text-xs">{children}</table></div>,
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
