import { Suspense, lazy } from "react";
import { replyTextClass } from "./conversationLook";

// Markdown を描く部品は、チャットを開いたときにだけ読み込む。
const MarkdownText = lazy(() => import("./MarkdownText"));

// ConversationMarkdown は、Claude が Markdown で書いた文（返事と計画）を、チャットの見た目（conversationLook.ts）の
// 大きさ・行間・字体で出す。arrivesByParagraph なら、段落ごとに上から順に現れる（index.css の .sshc-arrive-by-paragraph）。
export function ConversationMarkdown({ text, arrivesByParagraph = false }: { text: string; arrivesByParagraph?: boolean }) {
  return (
    <div className={`space-y-(--conversation-paragraph-gap) break-words ${replyTextClass} text-ink ${arrivesByParagraph ? "sshc-arrive-by-paragraph" : ""}`}>
      <Suspense fallback={<p className="whitespace-pre-wrap">{text}</p>}>
        <MarkdownText text={text} />
      </Suspense>
    </div>
  );
}
