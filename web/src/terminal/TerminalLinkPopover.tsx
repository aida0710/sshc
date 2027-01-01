import { useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslate } from "../i18n/context";
import { clipboard } from "../ui/clipboard";
import { menuGroupClass, menuItemClass, menuSurface } from "../ui/menuStyle";
import { isSafeHttpURL, urlHost, type TerminalLinkMatch } from "./links";
import type { LinkOpenChoice, LinkOpening } from "./localhostLinks";
import { useDismissibleLayer } from "../ui/useDismissibleLayer";
import { hiddenFrameStyle, useHiddenWithSection } from "../ui/useHiddenWithSection";
import { useToast } from "../ui/useToast";

export type TerminalLinkSelection = {
  link: TerminalLinkMatch;
  x: number;
  y: number;
};

export function openTerminalURL(target: string): boolean {
  if (!isSafeHttpURL(target)) return false;
  const parsed = new URL(target);
  const opened = window.open(parsed.href, "_blank", "noopener,noreferrer");
  if (opened !== null) opened.opener = null;
  return opened !== null;
}

// TerminalLinkPopover is the menu a clicked URL opens: it shows where the link goes before the browser
// opens it. A file path opens its preview instead, and comes here only when this session's files cannot
// be read, to be copied.
//
// opening は、別のマシンの localhost のリンク（localhostLinks.ts）の開き方である。forward なら［転送して開く］、ask なら
// ［転送して開く］と［そのまま開く］を出し、選んだ方法を onOpen に渡す。onOpen が無ければ、そのまま開く。
export function TerminalLinkPopover({
  selection,
  opening = "direct",
  onOpen = (choice) => {
    if (choice === "direct") openTerminalURL(selection.link.target);
  },
  onClose,
}: {
  selection: TerminalLinkSelection;
  opening?: LinkOpening;
  onOpen?: (choice: LinkOpenChoice) => void;
  onClose: () => void;
}) {
  const t = useTranslate();
  const showToast = useToast();
  const panel = useRef<HTMLDivElement>(null);
  const firstAction = useRef<HTMLButtonElement>(null);

  useHiddenWithSection(panel, true);
  // キーボードやスクリーンリーダーでも操作を選べるように、開いたら最初の操作へ
  // フォーカスを移し、Tab をパネルの中で回す。外へ出すと xterm が Tab をシェルへ
  // 送ってしまう。閉じたら、開く前にフォーカスのあったターミナルへ戻る。
  useDismissibleLayer({
    open: true,
    containerRefs: [panel],
    onDismiss: onClose,
    initialFocusRef: firstAction,
    trapFocus: true,
  });

  // 吹き出しは押すと閉じるので、コピーできたかはトーストで知らせる。
  function copy() {
    void clipboard.writeText(selection.link.target)
      .then(() => showToast(t("copy.done"), { tone: "success" }))
      .catch(() => showToast(t("copy.refused")))
      .finally(onClose);
  }

  function openURL(choice: LinkOpenChoice) {
    if (selection.link.kind !== "url") return;
    onOpen(choice);
    onClose();
  }

  const host = selection.link.kind === "url" ? urlHost(selection.link.target) : null;
  const openActions: Record<LinkOpening, { label: string; run: () => void }[]> = {
    direct: [{ label: t("terminal.linkOpenBrowser"), run: () => openURL("direct") }],
    forward: [{ label: t("terminal.linkOpenForwarded"), run: () => openURL("forwarded") }],
    ask: [
      { label: t("terminal.linkOpenForwarded"), run: () => openURL("forwarded") },
      { label: t("terminal.linkOpenDirect"), run: () => openURL("direct") },
    ],
  };
  const actions: { label: string; run: () => void }[] = [
    ...(selection.link.kind === "url" ? openActions[opening] : []),
    { label: t("terminal.linkCopy"), run: copy },
  ];

  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label={t("terminal.linkActions")}
      style={{ ...hiddenFrameStyle, left: Math.min(selection.x, Math.max(8, window.innerWidth - 260)), top: Math.min(selection.y, Math.max(8, window.innerHeight - 220)) }}
      className={`fixed z-above-dialog w-64 ${menuSurface}`}
    >
      {/* 行き先は切り詰めずに折り返し、ホストも別の行に出す。@ の前のユーザー名や長いサブドメインで、開く先のホストが
          吹き出しの外へ押し出されないようにする。 */}
      {host === null ? null : <p className="break-all px-3 pt-1.5 text-sm font-medium text-ink">{host}</p>}
      <p className="max-h-20 overflow-y-auto break-all px-3 py-1 font-mono text-xs text-ink-muted">{selection.link.target}</p>
      <div className={`grid ${menuGroupClass}`}>
        {actions.map((action, index) => (
          <button
            key={action.label}
            ref={index === 0 ? firstAction : undefined}
            type="button"
            className={menuItemClass()}
            onClick={action.run}
          >
            {action.label}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}
