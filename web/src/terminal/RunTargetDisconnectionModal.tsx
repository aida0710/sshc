import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";
import { IconButton } from "../ui/IconButton";
import { isDismissibleLayerOpen, useDismissibleLayer } from "../ui/useDismissibleLayer";

// RunTargetDisconnectionModal は、リモートセッションの接続が切れたことを、最後の画面と会話を後ろに描いたまま、その上に
// 大きく出す枠である。覆うのはターミナルの領域だけで、PC のサイドバーと実行先の切り替えはそのまま使える（ModalShell は
// 画面の全体を覆う）。スマホでは画面のほとんどを覆うので、ほかの画面へは閉じてから移る。閉じると、後ろの画面を読める。
export function RunTargetDisconnectionModal({ headingId, onDismiss, children }: {
  headingId: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const t = useTranslate();
  const panel = useRef<HTMLElement>(null);
  // 接続はいつでも切れる。ほかのダイアログを開いているあいだに切れたときは、層を重ねない。重ねると、そのダイアログが
  // 打ちかけのまま閉じる。
  const [aloneOnScreen] = useState(() => !isDismissibleLayerOpen());
  useDismissibleLayer({
    open: aloneOnScreen,
    containerRefs: [panel],
    // あとからサイドバーで開いたメニューは、このモーダルを閉じる理由にならない。
    onDismiss: (reason) => { if (reason !== "superseded") onDismiss(); },
    closeOnOutside: false,
  });
  useEffect(() => {
    const focused = document.activeElement;
    // 後ろのターミナルは操作できなくなる（inert）ので、そこで打っていたときはフォーカスを移す。サイドバーなど、ほかの
    // 所で打っているときは動かさない。
    if (aloneOnScreen && (focused === document.body || focused?.closest("[inert]") != null)) panel.current?.focus();
  }, [aloneOnScreen]);
  return (
    <div className="absolute inset-x-0 top-0 bottom-(--mobile-navigation-inset) z-40 flex items-center justify-center bg-canvas/20 p-4">
      <section ref={panel} tabIndex={-1} role="dialog" aria-labelledby={headingId} data-disconnection-modal
        className="sshc-modal-panel relative flex w-full max-w-2xl flex-col gap-5 rounded-lg border border-line bg-card p-8 shadow-card outline-none mobile-layout:p-5">
        <IconButton label={t("runTarget.closeDisconnection")} size="panel" onClick={onDismiss} className="absolute right-3 top-3"><Icon name="close" className="size-4" /></IconButton>
        {children}
      </section>
    </div>
  );
}
