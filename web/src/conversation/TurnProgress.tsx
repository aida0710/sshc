import { useTranslate } from "../i18n/context";
import { formatRunningTime } from "../ui/format";
import { useCurrentTime } from "../ui/useCurrentTime";
import { ApiRetryPill } from "./ApiRetryPill";
import { replyTextClass } from "./conversationLook";
import type { TerminalScreen } from "./terminalScreen";
import { useClaudeCodeTurn } from "./useClaudeCodeTurn";
import { WorkingStatusPill } from "./WorkingStatusPill";

// runningTimeRefreshMs は、作業中の時間を数え直す間隔である。秒まで出す。
const runningTimeRefreshMs = 1000;

// TurnProgress は、Claude Code が作業しているあいだ、会話の終わりに出す進み具合である。会話の記録には作業が進んでから
// しか出ないので、書きかけの返事と API の再試行を、ターミナルの画面から読んで足す。読めなければ、作業中とだけ言う。
//
// 会話は読み上げの領域（role="log"）の中にある。1秒ごとに変わる時間と、書くたびに変わる返事は、読み上げに出さない。
export function TurnProgress({ screen, startedAt, replyOnRecord }: {
  screen: TerminalScreen | undefined;
  // startedAt は、作業中になった時刻である。
  startedAt: string;
  // replyOnRecord は、会話の最後の発言が返事かである。書き終えた返事は、画面に残っているうちに記録へも出るので、
  // 書きかけとして重ねて出さない。
  replyOnRecord: boolean;
}) {
  const t = useTranslate();
  const turn = useClaudeCodeTurn(screen);
  return (
    <>
      {turn?.kind === "replying" && !replyOnRecord ? (
        <div aria-hidden="true" className={`whitespace-pre-wrap break-words ${replyTextClass} text-ink-muted`}>
          {turn.lines.map((line, index) => <p key={index}>{line}</p>)}
        </div>
      ) : null}
      {/* 発言ではないので、上下に少し間を足して、前の発言と入力欄から離す。 */}
      <div className="py-1">
        {turn?.kind === "retrying"
          ? <ApiRetryPill retry={turn} />
          : <WorkingStatusPill label={t("terminal.programStatusWorking")} detail={<RunningTime since={startedAt} />} />}
      </div>
    </>
  );
}

function RunningTime({ since }: { since: string }) {
  const now = useCurrentTime(runningTimeRefreshMs);
  return <>{formatRunningTime((now - Date.parse(since)) / 1000)}</>;
}
