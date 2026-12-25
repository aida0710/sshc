import { useState } from "react";
import { flushSync } from "react-dom";
import type { ActionMenuItem } from "./ActionMenu";
import { MenuItem } from "./MenuItems";
import { MenuPanel, type MenuPlacement } from "./MenuPanel";
import { useToast } from "./useToast";

// ActionMenuPanel は、ActionMenuItem の一覧を並べたメニューである。［…］（ActionMenu）が開くほか、［…］を出さない所
// （マウスで操作する PC の画面の SFTP のタブなど）では、右クリックした点（placement の point）に開く。
export function ActionMenuPanel({ label, items, placement, onClose }: {
  label: string;
  items: readonly ActionMenuItem[];
  placement: MenuPlacement;
  onClose: () => void;
}) {
  const showToast = useToast();
  // 開く前にフォーカスのあった所。点に開くメニューで、項目を動かす前にフォーカスを戻す先である。
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));

  // 項目を動かす前に、開いたボタン（点に開いたときは開く前にフォーカスのあった所）へフォーカスを戻す。項目が開く
  // ダイアログは、閉じるとそこへフォーカスを返し、モーダルの中ならそのモーダルから開いたものとして扱われ、後ろの
  // モーダルが開いたまま残る。スマホのシートは、開いている間フォーカスを外へ出さないので、先に閉じ終える（flushSync）。
  function select(item: ActionMenuItem) {
    flushSync(onClose);
    (placement.anchorRef?.current ?? opener)?.focus();
    if (item.unavailableReason === undefined) item.onSelect();
    else showToast(item.unavailableReason);
  }

  return (
    <MenuPanel label={label} {...placement} onClose={onClose}>
      {items.map((item) => (
        <MenuItem key={item.label} tone={item.tone} disabled={item.disabled === true} unavailable={item.unavailableReason !== undefined} title={item.unavailableReason ?? item.title} onSelect={() => select(item)}>
          {item.label}
        </MenuItem>
      ))}
    </MenuPanel>
  );
}
