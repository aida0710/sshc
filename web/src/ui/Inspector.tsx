import type { ReactNode, RefObject } from "react";
import { Icon } from "./icons";
import { useTranslate } from "../i18n/context";
import { IconButton } from "./IconButton";

export type InspectorContent = { label: string; attention: boolean; body: ReactNode } | null;

const inspectorId = "inspector";

export function InspectorToggle({
  label,
  open,
  attention,
  onToggle,
  buttonRef,
}: {
  label: string;
  open: boolean;
  attention: boolean;
  onToggle: () => void;
  buttonRef?: RefObject<HTMLButtonElement | null>;
}) {
  const t = useTranslate();
  const action = t(open ? "shell.inspectorHideNamed" : "shell.inspectorShowNamed", { label });
  const name = attention ? `${action} ${t("shell.inspectorAttention")}` : action;
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={name}
      aria-expanded={open}
      aria-controls={inspectorId}
      onClick={onToggle}
      className={`relative flex items-center gap-1.5 rounded-md border border-control-line px-2 py-1 text-ink transition-colors hover:border-accent/50 ${
        open ? "bg-select-fill" : "bg-card hover:bg-hover"
      }`}
    >
      <Icon name="inspector" className="h-4 w-4" />
      <span className="hidden max-w-44 truncate text-xs sm:inline">{label}</span>

      {attention ? (
        <span
          aria-hidden="true"
          className="absolute -right-1 -top-1 h-2 w-2 rounded-full border border-toolbar bg-notice-ink"
        />
      ) : null}
    </button>
  );
}

// InspectorPane は、詳細を出す区画である。広い画面ではページの横の列になる。狭い画面ではページを覆い、上のバーが
// あれば、その下の端（index.css の --phone-top-bar-bottom）から始まる。上のバーが無いとき（幅 1024px 未満の PC の窓）は、
// ページの見出しにある切り替えのボタンも覆うので、閉じるボタンを自分で持つ。
export function InspectorPane({
  label,
  underTopBar,
  onClose,
  children,
  paneRef,
}: {
  label: string;
  underTopBar: boolean;
  onClose: () => void;
  children: ReactNode;
  paneRef?: RefObject<HTMLElement | null>;
}) {
  const t = useTranslate();
  return (
    <aside
      ref={paneRef}
      tabIndex={-1}
      id={inspectorId}
      aria-label={label}
      className={`fixed inset-x-0 bottom-0 z-10 overflow-y-auto bg-sidebar p-3 lg:relative lg:inset-auto lg:z-auto lg:border-l lg:border-line ${underTopBar ? "top-(--phone-top-bar-bottom)" : "top-0"}`}
    >
      <div className="sticky top-0 z-[1] -mx-3 -mt-3 mb-1 flex justify-end bg-sidebar px-2 pt-2 lg:hidden">
        <IconButton label={t("shell.inspectorHideNamed", { label })} size="large"
          onClick={onClose}>
          <Icon name="close" className="size-4" />
        </IconButton>
      </div>
      {children}
    </aside>
  );
}
