import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { Icon } from "../ui/icons";
import { isImeComposing } from "../ui/imeComposition";
import { matchingSlashCommands, type SlashCommand } from "./slashCommands";

// maximumComposerLines は、入力欄が文字に合わせて伸びる行数である。それより長い文は欄の中でスクロールし、
// 会話が画面の大半を保つ。
const maximumComposerLines = 6;

// 入力欄の案内は、送った文を何が受け取るかを言う。
const composerPlaceholders: Record<"ready" | "working" | "question" | "other", MessageKey> = {
  ready: "conversation.composerPlaceholder",
  working: "conversation.composerQueuePlaceholder",
  question: "conversation.composerAnswerPlaceholder",
  other: "conversation.composerAnswerFirstPlaceholder",
};

const roundButton = "flex size-11 shrink-0 items-center justify-center rounded-full shadow-float";

// ConversationComposer は、チャットの入力欄である。打った文は、ターミナルの Claude Code に貼り付けとして送る。
// 送信は欄の横に置く。Claude Code が作業しているあいだは、送信の代わりに止めるボタンが出て、文を打つと送信に
// 戻る（送った文は Claude Code が順番を待たせる）。
export function ConversationComposer({ text, sendable, placeholder, enterSends, working, awaiting, onChange, onSubmit, onStop, onSendCommand }: {
  text: string;
  // sendable は、いま送れるかである。false のあいだも onSubmit は走り、送れない理由を知らせる。
  sendable: boolean;
  // placeholder は、送ることが文字を送る以外のこと（つなぎ直す）をするときの案内である。
  placeholder: string | undefined;
  // enterSends は、Enter が送るかである。そうでなければ Enter は改行し、Ctrl+Enter が送る。
  enterSends: boolean;
  working: boolean;
  // awaiting は、Claude Code がユーザーの返事を待っているときの、待っているものである。待っていなければ null。
  // 待っているあいだにターミナルへ送ったものは、その確認が受け取る。許可の確認では Enter が「はい」になるので、
  // 入力欄からは送らない。問いは打った文を答えとして受け取るので送れる。コマンドは、どちらのあいだも送らない。
  awaiting: "question" | "other" | null;
  onChange: (text: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  // onSendCommand は、スラッシュコマンドを送る。
  onSendCommand: (command: string, options: { opensMenu: boolean }) => void;
}) {
  const t = useTranslate();
  const field = useRef<HTMLTextAreaElement>(null);

  // 文字に合わせて欄を伸ばす。CSS の field-sizing は、まだどのスマホのブラウザにもあるわけではない。
  useLayoutEffect(() => {
    const element = field.current;
    if (element === null) return;
    const style = getComputedStyle(element);
    const lineHeight = Number.parseFloat(style.lineHeight);
    const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
    element.style.height = "auto";
    const tallest = Number.isFinite(lineHeight) ? maximumComposerLines * lineHeight + padding : Number.POSITIVE_INFINITY;
    element.style.height = `${Math.min(element.scrollHeight, tallest)}px`;
  }, [text]);

  const canSend = awaiting !== "other";

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // 日本語の変換を確定する Enter では送らない。
    if (event.key !== "Enter" || isImeComposing(event)) return;
    const sends = enterSends ? !event.shiftKey : event.ctrlKey || event.metaKey;
    if (!sends) return;
    event.preventDefault();
    if (canSend) onSubmit();
  }

  function chooseCommand(command: SlashCommand) {
    onChange("");
    onSendCommand(command.name, command);
  }

  const suggestions = awaiting === null ? matchingSlashCommands(text) : [];
  const showsStop = working && text === "";
  return (
    <div className="px-2.5 pb-2.5 pt-1.5">
      <div className="pointer-events-auto mx-auto max-w-3xl">
        {suggestions.length === 0 ? null : (
          <div role="listbox" aria-label={t("conversation.commands")} className="mb-2 overflow-hidden rounded-lg border border-line bg-card shadow-float">
            {suggestions.map((command) => (
              <button key={command.name} type="button" role="option" aria-selected={false} onClick={() => chooseCommand(command)}
                className="flex min-h-9 w-full items-center gap-3 border-b border-hairline px-3 text-left last:border-b-0 hover:bg-hover mobile-layout:min-h-11">
                <span className="shrink-0 font-mono text-ui text-ink">{command.name}</span>
                <span className="min-w-0 truncate text-xs text-ink-muted">{t(command.description)}</span>
              </button>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <textarea
            ref={field}
            rows={1}
            value={text}
            aria-label={t("conversation.composerField")}
            placeholder={placeholder ?? t(composerPlaceholders[awaiting ?? (working ? "working" : "ready")])}
            // 送る先はプログラムなので、打ったとおりに送る。
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            // 入力欄にはフォーカスの枠を出さない（ユーザーの判断、2026-12-03）。打つ場所はカーソルで分かる。
            // 欄の地は少し透かし、裏へ流れた会話が見えるようにする。字が読めるよう、裏はぼかす。
            data-focus-ring="none"
            className="block min-h-11 min-w-0 grow resize-none rounded-composer border border-line bg-card/75 px-3.5 py-2.5 text-base leading-6 text-ink shadow-float backdrop-blur-md placeholder:text-ink-faint desktop-layout:text-ui desktop-layout:leading-6"
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={keyDown}
          />
          {showsStop ? (
            // icon-button-exempt: 入力欄の横の丸いボタン。止める印は四角で、アイコンではない。
            <button type="button" aria-label={t("conversation.stop")} className={`${roundButton} border border-line bg-card`} onClick={onStop}>
              <span aria-hidden="true" className="size-3 rounded-[2px] border-2 border-ink" />
            </button>
          ) : (
            // icon-button-exempt: 入力欄の送信は、アクセントの色で塗った丸いボタンにする（スマホの入力欄の送信と同じ形）。
            <button type="button" aria-label={t("terminal.composerSend")} aria-disabled={!sendable} disabled={!canSend} onClick={onSubmit}
              className={`${roundButton} bg-accent text-accent-ink disabled:opacity-50 ${sendable ? "" : "opacity-50"}`}>
              <Icon name="arrowUp" className="size-5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
