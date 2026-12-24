import type { ConversationQuestion } from "./conversationBlocks";

// AnsweredQuestions は、答え終わった質問を「質問 → 答え」の形で残す。何を選んだかは、あとの会話を読むのに要るので、
// 道具の呼び出しのように閉じておかない。
export function AnsweredQuestions({ questions }: { questions: readonly ConversationQuestion[] }) {
  return (
    <div className="space-y-1 rounded-inset border border-line bg-card px-3 py-2 text-ui break-words">
      {questions.map((question, index) => (
        <p key={index} className="text-ink-muted">
          {question.text}
          {/* Claude Code は、答えていない質問を残したまま送ることもできる。 */}
          {question.answer === undefined ? null : <>{" → "}<span className="font-semibold text-ink">{question.answer}</span></>}
        </p>
      ))}
    </div>
  );
}
