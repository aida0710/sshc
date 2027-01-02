import { useId, type Ref } from "react";
import { useTranslate } from "../i18n/context";
import { ActivityMessageLine } from "./ActivityMessageLine";
import { rowProgramProgress } from "./programProgress";
import type { ScreenPreview } from "./screenPreview";
import type { ScreenTextArea } from "./screenPreviewFit";
import { ScreenPreviewImage } from "./ScreenPreviewImage";
import { isSessionOffline } from "./offlineCover";
import { activityGroupOf, activityMessage, type ActivitySession } from "./sessionActivity";
import { SessionMarker } from "./SessionMarker";
import { SessionNumber } from "./SessionNumber";
import { useNumberedDisplayTitle } from "./sessionNumbersContext";
import { sessionNameFont, terminalDisplayTitle, terminalSubtitle } from "./terminalPresentation";

// SessionOverviewTile は、セッションの全体表示のタイル1つである。上に最後の画面の縮小、下に状態の印とタイトル、
// その下に接続先（タイトルと同じなら出さない）とプログラムの最新の文を出す。印と文は、サイドバーの状態ごとの並びの行と同じものを使う。押すと、その
// セッションへ移る。
export function SessionOverviewTile({ entry, preview, area, current, hidden, buttonRef, previewRef, onChoose }: {
  entry: ActivitySession;
  // preview は、最後の画面の写し。このページでターミナルを組み立てたことの無いセッションでは null。
  preview: ScreenPreview | null;
  // area は、縮小画面で字を並べる所の比（previewTextArea）。
  area: ScreenTextArea;
  // current は、全体表示を開く前に出ていたセッションのタイルか。
  current: boolean;
  // hidden は、縮小画面をタイルの外で動かしているあいだ、タイルの中の縮小画面を隠すか。
  hidden: boolean;
  buttonRef: Ref<HTMLButtonElement> | undefined;
  previewRef: Ref<HTMLSpanElement> | undefined;
  onChoose: () => void;
}) {
  const t = useTranslate();
  const detailsId = useId();
  const { session } = entry;
  const title = terminalDisplayTitle(session);
  const numberedDisplayTitle = useNumberedDisplayTitle();
  const destination = terminalSubtitle(session, t, entry.runTarget);
  const message = activityMessage(t, entry);
  return (
    <li data-session-overview-tile={session.id}>
      <button
        ref={buttonRef}
        type="button"
        aria-label={numberedDisplayTitle(session)}
        aria-describedby={detailsId}
        aria-current={current ? "true" : undefined}
        onClick={onChoose}
        className={`sshc-focus-inset flex w-full min-w-0 flex-col gap-2 rounded-card border p-1.5 pb-2 text-left transition-colors ${current ? "border-accent bg-select-fill" : "border-line bg-card"}`}
      >
        <span
          ref={previewRef}
          data-flying={hidden ? "" : undefined}
          className="sshc-session-overview-preview block w-full overflow-hidden rounded-inset border border-line"
        >
          {preview === null ? <NoPreview /> : <ScreenPreviewImage preview={preview} area={area} offline={isSessionOffline(session)} />}
        </span>
        <span className="flex min-w-0 items-start gap-2 px-1">
          <SessionMarker session={session} unread={entry.unread} programStatus={entry.programStatus} programProgress={rowProgramProgress(session)} />
          <span className="min-w-0 grow">
            <span className="flex min-w-0 items-center gap-1.5 text-ui font-medium leading-[18px] text-ink">
              <span className={`min-w-0 truncate ${sessionNameFont(session)}`}>{title}</span>
              <SessionNumber session={session} />
            </span>
            <span id={detailsId} className="block">
              {destination === title ? null : (
                <span data-session-destination className="block truncate font-name text-2xs leading-[14px] text-ink-faint">{destination}</span>
              )}
              {message === null ? null : <ActivityMessageLine message={message} group={activityGroupOf(entry)} tooltip={false} />}
            </span>
          </span>
        </span>
      </button>
    </li>
  );
}

function NoPreview() {
  const t = useTranslate();
  return (
    <span className="flex size-full items-center justify-center bg-term-bg px-2 text-center text-2xs text-ink-faint">
      {t("terminal.sessionOverviewNoPreview")}
    </span>
  );
}
