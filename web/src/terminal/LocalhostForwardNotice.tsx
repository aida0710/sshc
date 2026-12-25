import { useTranslate } from "../i18n/context";
import { FloatNotice, type FloatNoticeTone } from "../ui/FloatNotice";
import { FloatNoticeAction } from "../ui/FloatNoticeAction";
import { FloatNoticeLayer } from "../ui/FloatNoticeLayer";
import { useClipboardCopy } from "../ui/useClipboardCopy";
import type { LocalhostForwardNotice as Notice } from "./useLocalhostLinkForwarding";

// 開いた・転送できなかった知らせを出しておく長さ。開いたアドレスを読み、［リンクをコピー］か［転送を止める］へ
// 手を動かすのに足りる長さにした。転送は止めるまで動き続ける。SSH のセッションの転送は、知らせが消えたあとも
// ［…］の［ポート転送］から止められる。
export const localhostForwardNoticeMs = 10_000;

// 知らせの段ごとの、枠と先頭の印の色。転送を待つあいだは回る印、開いたら ✓、転送できなければ警告の印になる。
const phaseTones: Record<Notice["phase"], FloatNoticeTone> = { forwarding: "neutral", opened: "success", failed: "danger" };

// LocalhostForwardNotice は、localhost のリンクを転送して開いたこと（useLocalhostLinkForwarding）の知らせである。
// 転送を待つ・開いた・転送できなかった、の段ごとに、先頭の印と文を入れ替え、何が起きたかを目で追えるようにする。
// 開いたあとと転送できなかったときは、しばらくして消える。新しいタブを開くとこのページは裏に回るが、裏にいるあいだは
// 時計が止まるので、戻ってきたときに読める（useNoticeExpiry）。
export function LocalhostForwardNotice({ notice, onStop, onDismiss }: {
  notice: Notice | null;
  onStop: () => void;
  onDismiss: () => void;
}) {
  return (
    <FloatNoticeLayer>
      {notice === null ? null : <LocalhostForwardNoticeCard key={notice.id} notice={notice} onStop={onStop} onDismiss={onDismiss} />}
    </FloatNoticeLayer>
  );
}

function LocalhostForwardNoticeCard({ notice, onStop, onDismiss }: { notice: Notice; onStop: () => void; onDismiss: () => void }) {
  const t = useTranslate();
  const about = { machine: notice.machine, destination: notice.destination };
  return (
    <FloatNotice
      tone={phaseTones[notice.phase]}
      waiting={notice.phase === "forwarding"}
      marker={{ "data-localhost-forward-notice": notice.phase }}
      visibleMs={notice.phase === "forwarding" ? null : localhostForwardNoticeMs}
      turn={notice.phase}
      onDismiss={onDismiss}
      closeButton
      actions={notice.phase === "opened" ? <OpenedForwardActions url={notice.url} stopping={notice.stopping} onStop={onStop} /> : undefined}
    >
      {/* loading-line-exempt: 画面の上に浮かぶ知らせの文で、待つ印は FloatNotice が先頭に出す。 */}
      <p className="break-words font-medium">
        {notice.phase === "forwarding" ? t("terminal.localhostForwarding", about)
          : notice.phase === "failed" ? t("terminal.localhostForwardFailed", about)
            : t(notice.reused ? "terminal.localhostForwardReused" : "terminal.localhostForwarded", about)}
      </p>
      {notice.phase === "failed" ? <p className="break-words text-ink-muted">{notice.reason}</p> : null}
      {/* ブラウザがタブを開くのを止めたときも、アドレスを押せば開ける。 */}
      {notice.phase === "opened" ? (
        <a href={notice.url} target="_blank" rel="noopener noreferrer" className="break-all font-mono text-ink-muted hover:text-ink hover:underline">
          {notice.url}
        </a>
      ) : null}
    </FloatNotice>
  );
}

// OpenedForwardActions は、開いたアドレスのコピーと、その転送を止める操作である。
function OpenedForwardActions({ url, stopping, onStop }: { url: string; stopping: boolean; onStop: () => void }) {
  const t = useTranslate();
  const { state, copy } = useClipboardCopy(url);
  return (
    <>
      <FloatNoticeAction onClick={copy}>{state === "copied" ? t("copy.copied") : t("terminal.linkCopy")}</FloatNoticeAction>
      <FloatNoticeAction busy={stopping} busyLabel={t("busy.stopping")} onClick={onStop}>{t("terminal.localhostForwardStop")}</FloatNoticeAction>
      {/* ボタンの名前が替わっただけでは読み上げられないので、結果を別に知らせる。断られたことは見える字で残す。 */}
      <span aria-live="polite" className={state === "failed" ? "text-danger" : "sr-only"}>
        {state === "copied" ? t("copy.done") : state === "failed" ? t("copy.refused") : ""}
      </span>
    </>
  );
}
