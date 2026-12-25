import { useId, type ReactNode, type RefObject } from "react";
import { ModalShell } from "../ui/ModalShell";
import { DialogHeading } from "../ui/DialogHeading";

// SFTPActionSheet is a menu on a phone: a sheet from the bottom of the screen, with its name and a way to close it.
// footer is what the person may want to know while choosing, under the choices.
export function SFTPActionSheet({ heading, onDismiss, returnFocusRef, footer, children }: {
  heading: string;
  onDismiss: () => void;
  returnFocusRef: RefObject<HTMLElement | null>;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <ModalShell labelledBy={headingId} onDismiss={onDismiss} closeOnOutside returnFocusRef={returnFocusRef} placement="sheet" layout="bands" panelClassName="max-h-[80dvh] w-full max-w-lg">
      <DialogHeading id={headingId} placement="band" heading={heading} close={{ onClose: onDismiss }} />
      <div role="menu" className="min-h-0 space-y-1 overflow-y-auto overscroll-contain p-2">{children}</div>
      {footer === undefined ? null : <div className="shrink-0 border-t border-line px-2 py-1.5">{footer}</div>}
    </ModalShell>
  );
}
