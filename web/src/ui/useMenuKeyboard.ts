import { useEffect, useRef, type RefObject } from "react";
import { arrowKeyFocusIndex } from "./arrowKeyFocus";

function items(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')]
    .filter((item) => !item.hasAttribute("disabled") && item.getAttribute("aria-disabled") !== "true");
}

export function useMenuKeyboard({
  open,
  menuRef,
  onClose,
}: {
  open: boolean;
  menuRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    if (menu === null) return;
    const activeMenu = menu;
    items(activeMenu)[0]?.focus();

    function navigate(event: KeyboardEvent) {
      if (event.key === "Tab") {
        queueMicrotask(() => close.current());
        return;
      }
      const available = items(activeMenu);
      const next = arrowKeyFocusIndex(event.key, available.indexOf(document.activeElement as HTMLElement), available.length);
      if (next === null) return;
      event.preventDefault();
      available[next]?.focus();
    }

    activeMenu.addEventListener("keydown", navigate);
    return () => activeMenu.removeEventListener("keydown", navigate);
  }, [menuRef, open]);
}
