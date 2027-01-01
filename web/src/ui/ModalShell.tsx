import { useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useDismissibleLayer, type DismissReason } from "./useDismissibleLayer";
import { hiddenFrameStyle, useHiddenWithSection } from "./useHiddenWithSection";

type ModalPlacement = "center" | "sheet" | "palette" | "fullscreen";

// ModalLayout は、枠の中の並べ方。DialogHeading と ActionArea の置き場所と対になる。
// - inline: 見出し、中身、ボタンの行を、同じ余白の中に上から並べる。確認や短い入力。
// - bands: 見出しとボタンの行を、枠の端まで届く帯として上と下に固定し、あいだの中身だけをスクロールする。
type ModalLayout = "inline" | "bands";

const panelLayouts: Record<ModalLayout, string> = {
  inline: "flex flex-col gap-3 p-4",
  bands: "flex flex-col overflow-hidden",
};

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
  focusesPanel = false,
  raisesKeyboard = false,
  returnFocusRef,
  placement = "center",
  layout = "inline",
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
  // focusesPanel は、開いたときのフォーカスをボタンや欄でなく枠に置く。initialFocusRef を省いただけでは、最初に
  // フォーカスできる要素（多くは左のボタン）に入る。
  focusesPanel?: boolean;
  // raisesKeyboard は、スマホでも initialFocusRef の入力欄にフォーカスしてキーボードを上げる（useDismissibleLayer）。
  raisesKeyboard?: boolean;
  returnFocusRef?: RefObject<HTMLElement | null>;
  placement?: ModalPlacement;
  layout?: ModalLayout;
  // panelClassName は、枠の幅と高さ。中の並べ方は layout で決める。
  panelClassName?: string;
  backdropClassName?: string;
  zIndexClassName?: string;
}) {
  const frameRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const firstFocusRef = focusesPanel ? panelRef : initialFocusRef;

  useHiddenWithSection(frameRef, open);
  useDismissibleLayer({
    open,
    containerRefs: [panelRef],
    onDismiss,
    dismissible,
    closeOnOutside,
    outsideDismissal: "click",
    ...(firstFocusRef === undefined ? {} : { initialFocusRef: firstFocusRef }),
    raisesKeyboard,
    ...(returnFocusRef === undefined ? {} : { returnFocusRef }),
    trapFocus: true,
  });

  if (!open) return null;

  return createPortal(
    <div
      ref={frameRef}
      data-modal-placement={placement}
      style={hiddenFrameStyle}
      className={`sshc-modal-frame fixed inset-0 ${zIndexClassName} flex bg-canvas/80 backdrop-blur-[2px] ${placementClasses[placement]} ${backdropClassName}`}
    >
      <section
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        // 枠に置いたフォーカスは、操作する部品を指していない。ブラウザの既定の枠線は出さない。
        className={`sshc-card sshc-modal-panel border border-control-line bg-card shadow-overlay outline-none ${panelLayouts[layout]} ${panelClassName}`}
      >
        {children}
      </section>
    </div>,
    document.body,
  );
}
