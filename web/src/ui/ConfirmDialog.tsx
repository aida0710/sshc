import { dialogHeading } from "./form";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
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
// キャンセルのボタンが取り消せない決定（記録を消すなど）のときは、閉じるだけの処理を渡す。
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
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const confirmation = usePendingResult();
  const locked = busy || confirmation.pending;
  const bodyId = `${id}-body`;
  const errorId = `${id}-error`;
  useFocusConfirmAfterUnlock(locked, confirmRef);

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
          ref={confirmRef}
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

// 処理中は両方のボタンを無効にするので、押した確認ボタンからフォーカスが外れ、ブラウザ
// によっては body へ落ちる。失敗してダイアログが開いたままなら、フォーカスを確認ボタンへ
// 戻し、キーボードでそのままやり直せるようにする。成功したら呼び手が閉じるので何もしない。
function useFocusConfirmAfterUnlock(locked: boolean, confirmRef: RefObject<HTMLButtonElement | null>) {
  const wasLocked = useRef(false);
  useEffect(() => {
    if (locked) {
      wasLocked.current = true;
      return;
    }
    if (!wasLocked.current) return;
    wasLocked.current = false;
    const confirmButton = confirmRef.current;
    if (confirmButton === null) return;
    if (confirmButton.closest('[role="dialog"]')?.contains(document.activeElement) === true) return;
    confirmButton.focus();
  }, [locked, confirmRef]);
}
