import { useCallback, useRef } from "react";
import { attachableImageTypes, handImageToClaudeCode, maximumAttachedImageBytes, type ClaudeCodeInput } from "../conversation/claudeCodeImageHandOver";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";

// PastedImageProgress は、貼り付けた画像1枚の進み具合である。handing-over は渡し始めた、read は Claude Code が読んだ。
// ほかは渡せなかった理由で、no-claude-code は前面に Claude Code が見つからない、claude-code-asking は Claude Code が
// 確認や問いの答えを待っている、unsupported-type は Claude Code に渡せない種類の画像、too-large は上限より大きい、
// not-read は Claude Code が読まなかった。
type PastedImageProgress = "handing-over" | "read" | "no-claude-code" | "claude-code-asking" | "unsupported-type" | "too-large" | "not-read";

// ClaudeCodeToPasteInto は、貼り付けた画像を渡す先の Claude Code である。
type ClaudeCodeToPasteInto = ClaudeCodeInput & {
  // asking は、Claude Code が確認や問いの答えを待っているかである。そのあいだに貼り付けた場所は、入力欄ではなく、
  // 確認や問いが受け取る。
  asking: boolean;
};

// progressMessages は、進み具合ごとの、ターミナルの知らせである。read は、入力欄に出る印が知らせになる。
const progressMessages = {
  "handing-over": "terminal.pasteImageSending",
  "no-claude-code": "terminal.pasteImageNeedsClaudeCode",
  "claude-code-asking": "terminal.pasteImageWhileAsked",
  "unsupported-type": "terminal.pasteImageTypeUnsupported",
  "too-large": "terminal.pasteImageTooLarge",
  "not-read": "terminal.pasteImageNotRead",
} satisfies Record<Exclude<PastedImageProgress, "read">, MessageKey>;

// usePastedImages は、ターミナルに貼り付けた画像を、前面の Claude Code に渡す関数を返す。進み具合は、ターミナルの
// 知らせ（notice）に出す。
//
// ターミナルへ送れるのは文字だけなので、画像は Claude Code と同じマシンのファイルに書き、その場所を貼り付ける
// （claudeCodeImageHandOver.ts）。返す関数は作り直さない。ターミナルの組み立ては、最初に受け取った関数を持ち続ける。
export function usePastedImages({ claudeCode, notice }: {
  claudeCode: ClaudeCodeToPasteInto;
  // notice は、ターミナルの知らせを変える。関数を渡すと、いま出ている知らせから次の知らせを決める。
  notice: (next: string | ((shown: string) => string)) => void;
}): (images: readonly Blob[]) => void {
  const t = useTranslate();
  const sending = t(progressMessages["handing-over"]);
  // 渡し終えたら、送信中の知らせを消す。そのあいだに出た別の知らせは消さない。
  const showProgress = (progress: PastedImageProgress) => notice(progress === "read" ? (shown) => shown === sending ? "" : shown : t(progressMessages[progress]));
  const latest = useRef({ claudeCode, showProgress });
  latest.current = { claudeCode, showProgress };
  // lastHandOver は、前の貼り付けを渡し終える約束である。Claude Code が読んだことは入力欄の印の数で確かめるので、
  // 次の貼り付けは、前のものを渡し終えてから渡す。
  const lastHandOver = useRef(Promise.resolve());

  return useCallback((images) => {
    lastHandOver.current = lastHandOver.current.then(() => handOverInOrder(images, () => latest.current));
  }, []);
}

// handOverInOrder は、画像を1枚ずつ渡す。渡せなかったら、残りは渡さない。渡せない種類の画像と大きすぎる画像だけは
// 飛ばして続ける。
async function handOverInOrder(images: readonly Blob[], current: () => { claudeCode: ClaudeCodeToPasteInto; showProgress: (progress: PastedImageProgress) => void }) {
  for (const image of images) {
    const { claudeCode, showProgress } = current();
    if (!attachableImageTypes.includes(image.type)) {
      showProgress("unsupported-type");
      continue;
    }
    if (image.size > maximumAttachedImageBytes) {
      showProgress("too-large");
      continue;
    }
    if (claudeCode.asking) {
      showProgress("claude-code-asking");
      return;
    }
    showProgress("handing-over");
    const handOver = await handImageToClaudeCode(image, claudeCode).catch(() => "not-read" as const);
    current().showProgress(handOver);
    if (handOver !== "read") return;
  }
}
