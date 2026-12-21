import type { HostKeyChange, SavedHostKey } from "../api/knownHosts";
import { useTranslate } from "../i18n/context";
import { NoticeFrame, noticeCardButton, type NoticeFocus } from "../ui/NoticeFrame";
import { Button, Notice } from "../ui/surface";
import { hostKeyTypeName } from "./hostKeyTypeName";
import { savedKeysDeletable, type HostKeyChangeReview } from "./useHostKeyChangeReview";

// HostKeyChangeCard は、ホスト鍵が変わったので接続しなかった接続先の、今回の鍵と保存済みの鍵を並べて見せ、古い鍵を
// known_hosts から削除して再接続するかを確かめる。ターミナルは終わったセッションの知らせの場所に、SFTP のタブは
// ファイルの一覧の場所に出す。新しい鍵を見せるのは、StrictHostKeyChecking が accept-new か no の接続先では、削除した
// あとの接続がその鍵を尋ねずに受け入れるためである。
export function HostKeyChangeCard({ change, review, focus }: {
  change: HostKeyChange;
  review: HostKeyChangeReview;
  focus: NoticeFocus;
}) {
  const t = useTranslate();
  const deletable = savedKeysDeletable(change);
  return (
    <NoticeFrame
      tone="notice"
      title={t("hostKeyChange.title", { target: change.alias || change.hostName })}
      body={t(deletable ? "hostKeyChange.body" : "hostKeyChange.bodyNotDeletable")}
      detail={(
        <>
          <dl className="mt-3 flex flex-col gap-2 text-xs leading-5">
            <div>
              <dt className="text-ink-muted">{t("hostKeyChange.offered")}</dt>
              <dd><KeyLine keyType={change.keyType} fingerprint={change.fingerprint} /></dd>
            </div>
            <div>
              <dt className="text-ink-muted">{t("hostKeyChange.saved")}</dt>
              <dd>
                <ul className="flex flex-col gap-1.5">
                  {change.savedKeys.map((saved) => (
                    <li key={`${saved.path}:${saved.line}`}>
                      <KeyLine keyType={saved.keyType} fingerprint={saved.fingerprint} />
                      <span className="block text-ink-muted [overflow-wrap:anywhere]"><SavedKeyPlace saved={saved} /></span>
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          </dl>
          {review.problem === "" ? null : <div className="mt-3"><Notice tone="danger">{review.problem}</Notice></div>}
        </>
      )}
      focus={focus}
      onDismiss={review.removing ? undefined : review.close}
    >
      <Button disabled={review.removing} onClick={review.close} className={noticeCardButton}>{t("terminal.hostKeyReject")}</Button>
      {!deletable ? null : (
        <Button kind="danger" busy={review.removing} busyLabel={t("busy.deleting")} onClick={review.removeSavedKeys} className={noticeCardButton}>
          {t("hostKeyChange.remove")}
        </Button>
      )}
    </NoticeFrame>
  );
}

function KeyLine({ keyType, fingerprint }: { keyType: string; fingerprint: string }) {
  return <span className="block break-all font-mono text-ink">{hostKeyTypeName(keyType)} {fingerprint}</span>;
}

// SavedKeyPlace は、鍵がどのファイルの何行目にあるかと、その行のホストの名前である。1行に複数の名前があると、削除で
// ほかの名前の鍵も消えるので、名前をすべて出す。ハッシュ化した行の名前は読めない。
function SavedKeyPlace({ saved }: { saved: SavedHostKey }) {
  const t = useTranslate();
  // 削除できるのは ~/.ssh/known_hosts の行だけなので、ほかのファイルのときだけパスを書く。
  const place = t("hostKeyChange.savedAt", { file: saved.deletable ? "known_hosts" : saved.path, line: String(saved.line) });
  return <>{saved.hashed ? place : `${place} · ${saved.hosts.join(", ")}`}</>;
}
