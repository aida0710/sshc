import { useState } from "react";
import { useTranslate } from "../i18n/context";
import { DisclosureChevron } from "../ui/DisclosureChevron";
import { Fold } from "../ui/Fold";
import { PathText } from "../ui/PathText";
import { ChangedLinesLabel } from "./ChangedLinesLabel";
import type { IdentifiedToolCall } from "./conversationBlocks";
import { hasContents, ToolCallContents } from "./ToolCallContents";
import { toolCallOutcome } from "./toolCallOutcome";
import { ToolCallOutcomeLabel } from "./ToolCallOutcomeLabel";
import { ranToolNames, staysInView, toolCallRuns, type ToolCallRun } from "./toolCallRuns";

// 行の字は大きさが混ざるので、下の線（baseline）でそろえる。
const row = "sshc-focus-inset flex w-full min-w-0 items-baseline gap-2 rounded-md py-1 text-left text-ui";
const quietRow = `${row} text-ink-faint`;
const quietButton = `${quietRow} hover:text-ink-muted`;
// 矢印は、道具の名前の行（20px）の真ん中に置く。行の全体の真ん中にそろえると、字の下の線でそろえた分だけ上にずれる。
const chevron = "mt-[3px] size-3.5 shrink-0 self-start text-ink-faint";

// Openness は、行を開いているかである。1件だった行があとからほかの呼び出しとまとまっても、開いていたものが閉じない
// よう、行の部品ではなくまとまり全体で持つ。
type Openness = {
  isOpen: (id: string) => boolean;
  isRunOpen: (run: ToolCallRun) => boolean;
  toggle: (id: string) => void;
  toggleRun: (run: ToolCallRun) => void;
};

function useOpenness(): Openness {
  const [openCalls, setOpenCalls] = useState<ReadonlySet<string>>(new Set());
  // まとめた行は、ユーザーが開け閉めするまで、中に開いている呼び出しがあれば開いておく。
  const [toggledRuns, setToggledRuns] = useState<ReadonlyMap<string, boolean>>(new Map());
  const isRunOpen = (run: ToolCallRun) => toggledRuns.get(run.id) ?? run.calls.some(({ id }) => openCalls.has(id));
  return {
    isOpen: (id) => openCalls.has(id),
    isRunOpen,
    toggle: (id) => setOpenCalls((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    }),
    toggleRun: (run) => setToggledRuns((current) => new Map(current).set(run.id, !isRunOpen(run))),
  };
}

// ToolCallRows は、PC のチャットで、続けて呼んだ道具を出す。ファイルを書き換えた呼び出しと失敗は1件ずつ残し、ほかは
// 1行にまとめる。isNew は、チャットを見ているあいだに足された呼び出しかで、短い動きで出す（index.css の .sshc-arrive）。
export function ToolCallRows({ calls, isNew }: { calls: readonly IdentifiedToolCall[]; isNew: (id: string) => boolean }) {
  const openness = useOpenness();
  return (
    <div className="flex flex-col">
      {toolCallRuns(calls).map((run) => {
        const [first] = run.calls;
        return (
          <div key={run.id} className={isNew(run.id) ? "sshc-arrive" : undefined}>
            {run.calls.length === 1 && first !== undefined
              ? <ToolCallRow identified={first} openness={openness} />
              : <FoldedRun run={run} openness={openness} />}
          </div>
        );
      })}
    </div>
  );
}

function FoldedRun({ run, openness }: { run: ToolCallRun; openness: Openness }) {
  const t = useTranslate();
  const open = openness.isRunOpen(run);
  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => openness.toggleRun(run)} className={quietButton}>
        <span className="shrink-0">{t("conversation.toolsRan", { count: run.calls.length })}</span>
        <span className="min-w-0 truncate text-xs">{ranToolNames(run.calls).join(t("conversation.toolNameSeparator"))}</span>
        <DisclosureChevron expanded={open} className={chevron} />
      </button>
      <Fold open={open}>
        <div className="ml-1 border-l border-line pl-3">
          {run.calls.map((identified) => <ToolCallRow key={identified.id} identified={identified} openness={openness} />)}
        </div>
      </Fold>
    </>
  );
}

function ToolCallRow({ identified, openness }: { identified: IdentifiedToolCall; openness: Openness }) {
  const t = useTranslate();
  const { id, call } = identified;
  const open = openness.isOpen(id);
  const loud = staysInView(call);
  const described = (
    <>
      <span className={`shrink-0 ${loud ? "font-medium" : ""}`}>{call.name}</span>
      {call.summary === "" ? null : (
        <span title={call.summary} className={`min-w-0 font-mono text-xs ${loud ? "rounded-sm bg-well px-1.5 py-0.5" : ""}`}>
          {/* 長い場所は、終わりにあるファイルの名前を残して始めを省く。 */}
          {call.fileChange === undefined ? <span className="block truncate">{call.summary}</span> : <PathText path={call.summary} />}
        </span>
      )}
      {call.fileChange?.lines === undefined || call.state === "errored" ? null : <ChangedLinesLabel lines={call.fileChange.lines} />}
      {call.state === "errored" ? <ToolCallOutcomeLabel outcome={toolCallOutcome(call)} className="text-xs" /> : null}
      {call.state === "pending" ? <span className="shrink-0 text-xs text-ink-faint">{t("conversation.toolPending")}</span> : null}
    </>
  );
  // 開いて見せるものが無い呼び出しは、押せないボタンにせず、ただの行にする。
  if (!hasContents(identified)) return <div className={loud ? `${row} text-ink` : quietRow}>{described}</div>;
  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => openness.toggle(id)} className={loud ? `${row} text-ink` : quietButton}>
        {described}
        <DisclosureChevron expanded={open} className={chevron} />
      </button>
      <Fold open={open}>
        <div className="space-y-2 pb-2 pt-1"><ToolCallContents identified={identified} /></div>
      </Fold>
    </>
  );
}
