import { imageMarks, type ClaudeCodeInputText } from "./claudeCodeInputDraft";

// SentPrompt は、Claude Code に送った文と、一緒に渡した画像である。
export type SentPrompt = { text: string; images: readonly Blob[] };

// pasteMark は、Claude Code が、貼り付けた長い文の代わりに入力欄に出す印（[Pasted text #2 +19 lines]）から、空白を
// 除いたものである。
const pasteMark = /\[Pastedtext#\d+(?:\+\d+lines)?\]/u;

// isReturnedPrompt は、Claude Code の入力欄の文 input が、送った prompt が戻ったものかを返す。入力欄は文を幅で折り返し、
// 長い貼り付けを印に替えるので、空白を除いて比べ、印のところは何があってもよいことにする。収まらずに隠れた行は、
// 見えている行の前に何があってもよいことにする。
export function isReturnedPrompt(input: ClaudeCodeInputText, prompt: SentPrompt): boolean {
  const marks = input.text.match(imageMarks)?.length ?? 0;
  if (input.rowsAbove === 0 && marks !== prompt.images.length) return false;
  const sent = withoutSpaces(prompt.text);
  const shown = withoutSpaces(input.text.replace(imageMarks, "")).split(pasteMark);
  if (input.rowsAbove > 0) shown.unshift("");
  return isJoinOf(sent, shown);
}

// isJoinOf は、text が、parts を順に、あいだに何かを挟んでつないだものかを返す。
function isJoinOf(text: string, parts: readonly string[]): boolean {
  const [start = "", ...rest] = parts;
  const end = rest.pop();
  if (end === undefined) return text === start;
  if (!text.startsWith(start)) return false;
  let from = start.length;
  for (const part of rest) {
    const found = text.indexOf(part, from);
    if (found < 0) return false;
    from = found + part.length;
  }
  return text.slice(from).endsWith(end);
}

function withoutSpaces(text: string): string {
  return text.replace(/\s/gu, "");
}
