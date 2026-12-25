import { useEffect, useRef, type RefObject } from "react";
import { arrowKeyFocusIndex } from "./arrowKeyFocus";

function items(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')]
    .filter((item) => !item.hasAttribute("disabled") && item.getAttribute("aria-disabled") !== "true");
}

export function useMenuKeyboard({
  open,
  menuRef,
  onTabAway,
}: {
  open: boolean;
  menuRef: RefObject<HTMLElement | null>;
  // onTabAway は、Tab で項目から離れるときに呼ぶ。フォーカスを閉じ込めるシートのメニューでは渡さない。
  onTabAway?: () => void;
}) {
  const tabAway = useRef(onTabAway);
  tabAway.current = onTabAway;
  useEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    if (menu === null) return;
    const activeMenu = menu;
    items(activeMenu)[0]?.focus();

    function navigate(event: KeyboardEvent) {
      if (event.key === "Tab") {
        queueMicrotask(() => tabAway.current?.());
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
