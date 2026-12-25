import { useId, useRef, type ReactNode, type RefObject } from "react";
import { DialogHeading } from "./DialogHeading";
import { menuSheetItems } from "./menuStyle";
import { ModalShell } from "./ModalShell";
import { useMenuKeyboard } from "./useMenuKeyboard";

// MenuSheet は、スマホの組み方のメニュー。画面の下から出るシートに、メニューの名前と［閉じる］、項目を並べる。
export function MenuSheet({ label, returnFocusRef, footer, onClose, children }: {
  label: string;
  // returnFocusRef は、閉じたあとにフォーカスを戻すボタン。無ければ、開く前にフォーカスがあった所へ戻す。
  returnFocusRef: RefObject<HTMLElement | null> | undefined;
  footer: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const headingId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  // Tab はシートの中（［閉じる］と項目）を回るので、onTabAway は渡さない。
  useMenuKeyboard({ open: true, menuRef });

  return (
    <ModalShell labelledBy={headingId} onDismiss={onClose} closeOnOutside {...(returnFocusRef === undefined ? {} : { returnFocusRef })}
      placement="sheet" layout="bands" panelClassName="max-h-[80dvh] w-full max-w-lg">
      <DialogHeading id={headingId} placement="band" heading={label} close={{ onClose }} />
      <div ref={menuRef} role="menu" aria-labelledby={headingId} className={`min-h-0 overflow-y-auto overscroll-contain px-1 py-2 ${menuSheetItems}`}>
        {children}
      </div>
      {/* 補足は読み込むまで空のことがあり、そのあいだは線だけが残らないよう隠す。 */}
      {footer === undefined ? null : <div className="shrink-0 border-t border-line px-2 py-1.5 empty:hidden">{footer}</div>}
    </ModalShell>
  );
}
