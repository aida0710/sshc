import { dialogHeading } from "./form";
import { useRef, type ReactNode, type RefObject } from "react";
import { ModalShell } from "./ModalShell";
import { Button, Notice } from "./surface";
import { usePendingResult } from "./usePendingResult";
import { ActionArea } from "./ActionArea";

// ConfirmDialog は、取り消せない操作の前に確かめる。
//
// 確かめた操作の失敗をどこに出すかは、呼び手が次のどちらかに決める。
// - 閉じずに待つ: onConfirm から Promise を返し、失敗の文を error で渡す。失敗は
//   このダイアログの中に出る（背面に出すとダイアログに隠れ、ユーザーは気づかずに
//   繰り返す）。成功したら呼び手がダイアログを閉じる。設定ファイル・鍵のゴミ箱・
//   背景画像・SFTP・known_hosts の削除と、Connections の一覧からの削除がこちら。
// - 先に閉じる: onConfirm の中でダイアログを閉じてから操作を始め、失敗は背面の画面に
//   出す。ダイアログが残らないので、失敗が隠れない。接続の管理パネル・シークレット・VPN
//   プロファイル・スニペットの削除などがこちら。
// onConfirm が Promise を返す間と busy の間は、両方のボタンとダイアログを閉じる操作を
// 止め、二度押しで要求が 2 回飛ばないようにする。その間、確認ボタンは回転の印と busyLabel
// （「削除中…」）に替わり、押したことが受け付けられて進んでいると分かるようにする。先に閉じる
// ダイアログはこの間が無いので、busyLabel に null を渡す。
// onDismiss は、Esc や背景で閉じたときの処理である。省くとキャンセルと同じに扱う。
// キャンセルのボタンが取り消せない決定（記録を消すなど）のときは、閉じるだけの処理を渡す。そのときは
// initialFocus も "panel" にする。どちらのボタンも決定なので、打ちかけの Enter で片方に決まらないよう、
// 開いた直後のフォーカスを枠に置く。
// confirmDisabled は、確かめる内容がまだ揃っていない間（確認の前提をサーバーから
// 読み込んでいる間など）、確認ボタンだけを止める。キャンセルとダイアログを閉じる
// 操作は止めない。開いた直後のフォーカスもキャンセルに置いたままにする。
export function ConfirmDialog({
  id,
  heading,
  body,
  confirmLabel,
  busyLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  onDismiss = onCancel,
  returnFocusRef,
  confirmKind = "danger",
  busy = false,
  confirmDisabled = false,
  error = "",
  initialFocus = "cancel",
}: {
  id: string;
  heading: string;
  body: ReactNode;
  confirmLabel: string;
  busyLabel: string | null;
  cancelLabel: string;
  onConfirm: () => void | Promise<unknown>;
  onCancel: () => void;
  onDismiss?: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
  confirmKind?: "primary" | "danger";
  busy?: boolean;
  confirmDisabled?: boolean;
  error?: string;
  initialFocus?: "cancel" | "panel";
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmation = usePendingResult();
  const locked = busy || confirmation.pending;
  const bodyId = `${id}-body`;
  const errorId = `${id}-error`;

  function confirm() {
    if (locked || confirmDisabled) return;
    confirmation.watch(onConfirm());
  }

  return (
    <ModalShell
      labelledBy={id}
      describedBy={error === "" ? bodyId : `${bodyId} ${errorId}`}
      onDismiss={onDismiss}
      dismissible={!locked}
      initialFocusRef={cancelRef}
      focusesPanel={initialFocus === "panel"}
      {...(returnFocusRef === undefined ? {} : { returnFocusRef })}
      panelClassName="flex w-full max-w-sm flex-col gap-3 p-4"
    >
      <h2 id={id} className={dialogHeading}>
        {heading}
      </h2>
      <div id={bodyId} className="flex flex-col gap-3">{body}</div>
      {error === "" ? null : (
        <Notice tone="danger" id={errorId}>{error}</Notice>
      )}
      <ActionArea placement="inline">
        <Button ref={cancelRef} disabled={locked} onClick={onCancel} className="focus:outline-2 focus:outline-offset-2 focus:outline-accent">
          {cancelLabel}
        </Button>
        <Button
          kind={confirmKind}
          busy={locked}
          busyLabel={busyLabel}
          disabled={confirmDisabled}
          onClick={confirm}
          className="focus:outline-2 focus:outline-offset-2 focus:outline-accent"
        >
          {confirmLabel}
        </Button>
      </ActionArea>
    </ModalShell>
  );
}
