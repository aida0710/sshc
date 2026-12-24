import { Suspense, lazy } from "react";

// Markdown を描く部品は、チャットを開いたときにだけ読み込む。
const MarkdownText = lazy(() => import("./MarkdownText"));

// ConversationMarkdown は、Claude が Markdown で書いた文（返事と計画）を、チャットの見た目（conversationLook.ts）の
// 大きさ・行間・字体で出す。
export function ConversationMarkdown({ text }: { text: string }) {
  return (
    <div className="space-y-(--conversation-paragraph-gap) break-words text-(length:--conversation-text-size) leading-(--conversation-line-height) font-(family-name:--conversation-font) text-ink">
      <Suspense fallback={<p className="whitespace-pre-wrap">{text}</p>}>
        <MarkdownText text={text} />
      </Suspense>
    </div>
  );
}
