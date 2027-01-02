import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { revealOnHoverAtPcSize } from "../ui/ActionMenu";
import { Icon } from "../ui/icons";
import { IconButton } from "../ui/IconButton";
import { hoverCardQuietProps } from "./sessionHoverCardContext";
import { numberedTitle } from "./sessionNumbers";
import { useSessionNumberOf } from "./sessionNumbersContext";

// SessionRowActions は、サイドバーのセッションの行の右端のボタン（［…］か［複製］と、［×］）である。PC の大きさの画面では、
// 載せた行（とキーボードで触れた行）だけに、名前の行の端へ重ねて出す。スマホの組み方では行の中に常に出す。
//
// duplicateInRow のときは［…］の代わりに［複製］を置く。PC では、名前の変更はダブルクリック、並べ替え・ワークスペースへの
// 移動・分割はドラッグでできるので、残る操作のうちよく使う複製をボタンにする。メニューは右クリックで開く。
export function SessionRowActions({ session, selected, menuOpen, duplicateInRow, canDuplicate, onToggleMenu, onDuplicate, onClose }: {
  session: TerminalSession;
  selected: boolean;
  menuOpen: boolean;
  duplicateInRow: boolean;
  canDuplicate: boolean;
  // onToggleMenu は［…］で、開いていれば閉じ、閉じていれば押したボタンの横に開く。
  onToggleMenu: (trigger: HTMLButtonElement) => void;
  onDuplicate: () => void;
  // onClose は［×］で、skipConfirmation は Shift を押しながら押したことである。
  onClose: (skipConfirmation: boolean) => void;
}) {
  const t = useTranslate();
  const title = numberedTitle(session.title, useSessionNumberOf()(session));
  return (
    <div {...hoverCardQuietProps} className={`flex shrink-0 items-center gap-0.5 desktop-layout:absolute desktop-layout:right-1.5 desktop-layout:top-[2px] desktop-layout:rounded-md ${
      selected ? "desktop-layout:bg-select-fill" : "desktop-layout:bg-hover"
    } ${menuOpen ? "" : revealOnHoverAtPcSize}`}>
      {duplicateInRow ? (
        <IconButton label={t("terminal.duplicateSession", { title })} size="row" dense className="relative focus:bg-select-fill"
          disabled={!canDuplicate} onClick={onDuplicate}>
          <Icon name="duplicate" className="size-3.5" />
        </IconButton>
      ) : (
        <IconButton label={t("terminal.rowMenu", { title })} size="row" dense className="relative focus:bg-select-fill"
          data-session-menu-trigger aria-expanded={menuOpen} onClick={(event) => onToggleMenu(event.currentTarget)}>
          <Icon name="moreHorizontal" className="size-3.5" />
        </IconButton>
      )}
      <IconButton label={t("terminal.closeSession", { title })} size="row" dense className="relative focus:bg-select-fill"
        onClick={(event) => onClose(event.shiftKey)}>
        <Icon name="close" className="size-3.5" />
      </IconButton>
    </div>
  );
}
