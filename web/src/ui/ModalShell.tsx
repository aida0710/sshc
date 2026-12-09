import { useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useDismissibleLayer, type DismissReason } from "./useDismissibleLayer";

type ModalPlacement = "center" | "sheet" | "palette" | "fullscreen";

// fullscreen gives the panel the whole screen, as a phone shows a picture; the panel says how it fills it.
const placementClasses: Record<ModalPlacement, string> = {
  center: "items-center justify-center p-4",
  sheet: "items-end justify-center p-3 sm:items-center",
  palette: "items-start justify-center px-3 pt-[10vh] md:pt-[14vh]",
  fullscreen: "items-stretch justify-stretch",
};

export function ModalShell({
  open = true,
  labelledBy,
  describedBy,
  children,
  onDismiss,
  dismissible = true,
  closeOnOutside = false,
  initialFocusRef,
  raisesKeyboard = false,
  returnFocusRef,
  placement = "center",
  panelClassName = "w-full max-w-lg",
  backdropClassName = "",
  zIndexClassName = "z-50",
}: {
  open?: boolean;
  labelledBy: string;
  describedBy?: string;
  children: ReactNode;
  onDismiss: (reason: DismissReason) => void;
  dismissible?: boolean;
  closeOnOutside?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  // raisesKeyboard は、スマホでも initialFocusRef の入力欄にフォーカスしてキーボードを上げる（useDismissibleLayer）。
  raisesKeyboard?: boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
  placement?: ModalPlacement;
  panelClassName?: string;
  backdropClassName?: string;
  zIndexClassName?: string;
}) {
  const panelRef = useRef<HTMLElement>(null);

  useDismissibleLayer({
    open,
    containerRefs: [panelRef],
    onDismiss,
    dismissible,
    closeOnOutside,
    ...(initialFocusRef === undefined ? {} : { initialFocusRef }),
    raisesKeyboard,
    ...(returnFocusRef === undefined ? {} : { returnFocusRef }),
    trapFocus: true,
  });

  if (!open) return null;

  return createPortal(
    <div
      data-modal-placement={placement}
      className={`sshc-modal-frame fixed inset-0 ${zIndexClassName} flex bg-canvas/80 backdrop-blur-[2px] ${placementClasses[placement]} ${backdropClassName}`}
    >
      <section
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        className={`sshc-card sshc-modal-panel border border-control-line bg-card shadow-overlay ${panelClassName}`}
      >
        {children}
      </section>
    </div>,
    document.body,
  );
}
