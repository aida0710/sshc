import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { Icon } from "../ui/icons";
import { isImeComposing } from "../ui/imeComposition";
import { MenuChoiceItem, MenuGroup, MenuItem } from "../ui/MenuItems";
import { MenuPanel } from "../ui/MenuPanel";
import { modelName } from "./modelName";
import { effortLevels, matchingSlashCommands, slashCommands, type EffortLevel, type SlashCommand } from "./slashCommands";

// maximumComposerLines は、入力欄が文字に合わせて伸びる行数である。それより長い文は欄の中でスクロールし、
// 会話が画面の大半を保つ。
const maximumComposerLines = 6;

const effortNames: Record<EffortLevel, MessageKey> = {
  low: "conversation.effortLow",
  medium: "conversation.effortMedium",
  high: "conversation.effortHigh",
  xhigh: "conversation.effortXhigh",
  max: "conversation.effortMax",
};

// Claude Code のモードの名前（記録の permissionMode）と、画面での呼び名。
const permissionModeNames: Record<string, MessageKey> = {
  default: "conversation.modeDefault",
  acceptEdits: "conversation.modeAcceptEdits",
  plan: "conversation.modePlan",
  auto: "conversation.modeAuto",
  bypassPermissions: "conversation.modeBypassPermissions",
};

// 入力欄の案内は、送った文を何が受け取るかを言う。
const composerPlaceholders: Record<"ready" | "working" | "question" | "other", MessageKey> = {
  ready: "conversation.composerPlaceholder",
  working: "conversation.composerQueuePlaceholder",
  question: "conversation.composerAnswerPlaceholder",
  other: "conversation.composerAnswerFirstPlaceholder",
};

const chip = "flex h-9 min-w-0 items-center rounded-full bg-hover px-3.5 text-xs";
const modelCommand = slashCommands.find((command) => command.name === "/model");

function isEffortLevel(effort: string | undefined): effort is EffortLevel {
  return effortLevels.some((level) => level === effort);
}

// ConversationComposer は、チャットの入力欄である。打った文は、ターミナルの Claude Code に貼り付けとして送る。
// 下の段に、今のモデルと effort、モード、送信を置く。Claude Code が作業しているあいだは、送信の代わりに
// 止めるボタンが出て、文を打つと送信に戻る（送った文は Claude Code が順番を待たせる）。
export function ConversationComposer({ text, sendable, placeholder, enterSends, working, awaiting, model, effort, permissionMode, onChange, onSubmit, onStop, onSendCommand, onCycleMode }: {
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
  // 入力欄からは送らない。問いは打った文を答えとして受け取るので送れる。コマンドとモードの切り替えは、どちらの
  // あいだも送らない。
  awaiting: "question" | "other" | null;
  model: string | undefined;
  effort: string | undefined;
  // permissionMode は、今のモードである。分からなければ undefined で、モードのボタンは名前を出さない。
  permissionMode: string | undefined;
  onChange: (text: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  // onSendCommand は、スラッシュコマンドを送る。command は名前と引数（"/effort high"）。
  onSendCommand: (command: string, options: { opensMenu: boolean }) => void;
  // onCycleMode は、Claude Code のモードを次へ切り替える。
  onCycleMode: () => void;
}) {
  const t = useTranslate();
  const field = useRef<HTMLTextAreaElement>(null);
  const modelChip = useRef<HTMLButtonElement>(null);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);

  // 文字に合わせて欄を伸ばす。CSS の field-sizing は、まだどのスマホのブラウザにもあるわけではない。
  useLayoutEffect(() => {
    const element = field.current;
    if (element === null) return;
    const style = getComputedStyle(element);
    const lineHeight = Number.parseFloat(style.lineHeight);
    element.style.height = "auto";
    const tallest = Number.isFinite(lineHeight) ? maximumComposerLines * lineHeight : Number.POSITIVE_INFINITY;
    element.style.height = `${Math.min(element.scrollHeight, tallest)}px`;
  }, [text]);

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

  const canSend = awaiting !== "other";
  const suggestions = awaiting === null ? matchingSlashCommands(text) : [];
  const showsStop = working && text === "";
  const modelLabel = model === undefined
    ? null
    : isEffortLevel(effort) ? t("conversation.modelWithEffort", { model: modelName(model), effort: t(effortNames[effort]) }) : modelName(model);
  const modeName = permissionMode === undefined ? undefined : permissionModeNames[permissionMode];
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
        <div className="rounded-composer border border-line bg-card px-2.5 pb-2.5 pt-3 shadow-float">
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
            className="block w-full resize-none bg-transparent px-1.5 text-base leading-6 text-ink placeholder:text-ink-faint desktop-layout:text-ui desktop-layout:leading-5"
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={keyDown}
          />
          <div className="mt-2.5 flex items-center gap-2">
            {modelLabel === null ? null : (
              <button ref={modelChip} type="button" aria-haspopup="menu" aria-expanded={modelMenuOpen} disabled={awaiting !== null} className={`${chip} shrink-0 text-ink disabled:opacity-50`} onClick={() => setModelMenuOpen(!modelMenuOpen)}>
                {modelLabel}
              </button>
            )}
            <button type="button" title={t("conversation.cycleMode")} disabled={awaiting !== null} className={`${chip} text-ink-muted disabled:opacity-50`} onClick={onCycleMode}>
              <span className="truncate">{t(modeName ?? "conversation.cycleMode")}</span>
            </button>
            <span className="grow" />
            {showsStop ? (
              <button type="button" aria-label={t("conversation.stop")} className="flex size-9 shrink-0 items-center justify-center rounded-full bg-hover" onClick={onStop}>
                <span aria-hidden="true" className="size-3 rounded-[2px] border-2 border-ink" />
              </button>
            ) : (
              // icon-button-exempt: 入力欄の送信は、アクセントの色で塗った丸いボタンにする（スマホの入力欄の送信と同じ形）。
              <button type="button" aria-label={t("terminal.composerSend")} aria-disabled={!sendable} disabled={!canSend} onClick={onSubmit}
                className={`flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink disabled:opacity-50 ${sendable ? "" : "opacity-50"}`}>
                <Icon name="arrowUp" className="size-4" />
              </button>
            )}
          </div>
        </div>
      </div>
      {modelMenuOpen ? (
        <MenuPanel label={t("conversation.modelMenu")} anchorRef={modelChip} align="start" onClose={() => setModelMenuOpen(false)}>
          {modelCommand === undefined ? null : (
            <MenuItem onSelect={() => { setModelMenuOpen(false); onSendCommand(modelCommand.name, modelCommand); }}>{t("conversation.changeModel")}</MenuItem>
          )}
          <MenuGroup heading={t("conversation.effort")}>
            {effortLevels.map((level) => (
              <MenuChoiceItem key={level} role="menuitemradio" label={t(effortNames[level])} hint="" checked={effort === level}
                onSelect={() => { setModelMenuOpen(false); onSendCommand(`/effort ${level}`, { opensMenu: false }); }} />
            ))}
          </MenuGroup>
        </MenuPanel>
      ) : null}
    </div>
  );
}
