import type { ReactNode, Ref } from "react";
import { useTranslate } from "../i18n/context";
import { hintText } from "./form";
import { IconButton } from "./IconButton";
import { Icon } from "./icons";

// DialogHeadingPlacement は、見出しを置く場所。ModalShell の layout、ActionArea の placement と対になる。
// - inline: 確認や短い入力のダイアログ。中身と一緒に流れるので、線は引かない。
// - band: 中身がスクロールするダイアログとシート。上に固定し、スクロールする中身と分けるため、下に線を引く。
export type DialogHeadingPlacement = "inline" | "band";

const placementFrames: Record<DialogHeadingPlacement, string> = {
  inline: "",
  band: "shrink-0 border-b border-line px-4 py-3",
};

export type DialogClose = {
  onClose: () => void;
  disabled?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

// DialogHeading は、ダイアログとシートの見出しである。右に置けるのは、その場の操作（actions）と、閉じる［×］（close）。
// ［×］は、下にボタンの行が無いダイアログだけに置く。行があるダイアログは［閉じる］か［キャンセル］をその行に置き、
// 同じ操作を2か所に出さない。
export function DialogHeading({ id, heading, placement = "inline", description, descriptionId, actions, close, children }: {
  // id は、ModalShell の labelledBy に渡すものと同じにする。
  id: string;
  heading: ReactNode;
  placement?: DialogHeadingPlacement;
  description?: ReactNode;
  descriptionId?: string | undefined;
  actions?: ReactNode;
  close?: DialogClose;
  // children は、見出しと一緒に上に固定するもの（検索欄、比べ方の選択）。
  children?: ReactNode;
}) {
  const t = useTranslate();
  return (
    <header className={placementFrames[placement]}>
      <div className="flex items-start gap-3">
        {/* 説明も見出しと同じ列に置く。下に回すと、スマホで 44px になる［×］の押せる範囲が説明に重なる。 */}
        <div className="min-w-0 grow">
          <h2 id={id} className="text-base font-semibold text-ink [overflow-wrap:anywhere]">{heading}</h2>
          {description === undefined ? null : <div id={descriptionId} className={`mt-1 ${hintText}`}>{description}</div>}
        </div>
        {actions === undefined && close === undefined ? null : (
          // ボタン（PC は 32px、スマホは 44px）を見出しの1行（24px）の真ん中に置き、見出しの行の高さを変えない。
          <div className="-my-1 flex shrink-0 items-center gap-1 mobile-layout:-my-2.5">
            {actions}
            {close === undefined ? null : (
              // 印の右の端を、下の中身の右の端にそろえる。枠の角に寄るので、フォーカスの枠は内側に描く。
              <IconButton ref={close.ref} label={t("dialog.close")} size="panel" disabled={close.disabled} onClick={close.onClose} className="sshc-focus-inset -mr-2 mobile-layout:-mr-3.5">
                <Icon name="close" className="size-4" />
              </IconButton>
            )}
          </div>
        )}
      </div>
      {children === undefined ? null : <div className="mt-3">{children}</div>}
    </header>
  );
}
