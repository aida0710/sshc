import type { DragEvent, MouseEvent, PointerEvent } from "react";
import type { HostEntry, HostMetadata } from "../api/config";
import { useTranslate } from "../i18n/context";
import { ActionMenu, revealOnHover, type ActionMenuItem } from "../ui/ActionMenu";
import { connectionAddress } from "./connectionAddress";
import type { LastConnected } from "./ConnectionCard";
import { draggableCursor } from "../ui/dragAndDropLook";
import { Icon } from "../ui/icons";
import { OperatingSystemIcon } from "../ui/OperatingSystemIcon";
import { VPNRoute } from "../vpn/VPNRoute";

function targetFor(host: HostEntry): string {
  const address = connectionAddress({ hostName: host.hostName ?? "", user: host.user ?? "", port: host.port ?? "" });
  return address === "" ? host.file.path ?? host.file.absolute : address;
}

// RowColumns lay a row out across a list that has the whole width (nothing is open beside it): when it was
// last connected follows the name and the destination. The group is the heading above the row.
export type RowColumns = { lastConnected: LastConnected | null };

type ConnectionRowProps = {
  host: HostEntry;
  columns?: RowColumns | undefined;
  os: HostMetadata["os"];
  colour: string;
  tags: readonly string[];
  // vpn は、この接続が通るVPNプロファイルの名前である。空なら通らない。
  vpn: string;
  duplicateAlias: boolean;
  descriptionId: string;
  // opened はエディタで開いている行、chosen は複数選択に入っている行。
  // choosing のあいだ（1件でも選んでいるか、スマホの選択中）は chosen の行だけを強く見せる。
  opened: boolean;
  chosen: boolean;
  choosing: boolean;
  // スマホの選択中は、行の先頭にチェックを出す。
  showCheckbox: boolean;
  // longPressChooses は、タッチの長押しが行を選ぶか（スマホの組み方）。選ばない PC の組み方では、長押しでも右クリックと
  // 同じメニューを開く。
  longPressChooses: boolean;
  draggable: boolean;
  menuItems: readonly ActionMenuItem[];
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onClick: (event: MouseEvent) => void;
  onPointerDown: (event: PointerEvent) => void;
  onPointerEnd: () => void;
  onDragStart: (event: DragEvent) => void;
  onDragEnd: () => void;
};

// ConnectionRow は、接続先の一覧の1行（開く・選ぶボタンと、その接続先の「…」）である。
export function ConnectionRow({
  host, columns, os, colour, tags, vpn, duplicateAlias, descriptionId,
  opened, chosen, choosing, showCheckbox, longPressChooses, draggable,
  menuItems, menuOpen, onMenuOpenChange,
  onClick, onPointerDown, onPointerEnd, onDragStart, onDragEnd,
}: ConnectionRowProps) {
  const t = useTranslate();
  const highlighted = choosing ? chosen : opened;
  const aliasLine = (
    <span className="flex min-w-0 items-center gap-1.5">
      <span title={host.identity.alias} className="truncate font-name">{host.identity.alias}</span>
      {duplicateAlias ? <Icon name="warning" className="size-3.5 text-notice-ink" /> : null}
    </span>
  );
  // 同じ名前の接続先が並ぶときは、どのファイルの行かを添えて見分けられるようにする。
  const destination = duplicateAlias ? `${targetFor(host)} · ${host.file.path ?? host.file.absolute}:${host.line}` : targetFor(host);
  const tagLabels = tags.map((tag) => <span key={tag} className="shrink-0 rounded-sm bg-toolbar px-1 text-3xs text-ink-muted">{tag}</span>);
  return (
    <li
      className="group/row relative"
      onContextMenu={menuItems.length === 0 ? undefined : (event) => {
        if (longPressChooses && (event.nativeEvent as globalThis.PointerEvent).pointerType === "touch") return;
        event.preventDefault();
        onMenuOpenChange(true);
      }}
    >
      <button
        type="button"
        aria-label={host.identity.alias}
        title={host.identity.alias}
        aria-current={opened ? "true" : undefined}
        aria-pressed={choosing ? chosen : undefined}
        aria-describedby={descriptionId}
        draggable={draggable}
        onMouseDown={(event) => {
          // Shift を押したクリックで、ブラウザが文字を範囲選択しないようにする。
          if (event.shiftKey) event.preventDefault();
        }}
        onClick={onClick}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerEnd}
        onPointerLeave={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        className={`w-full select-none rounded-md py-[7px] pl-3.5 text-left text-ui text-ink transition-colors ${menuItems.length === 0 ? "pr-3.5" : "pr-11 hover-reveal:pr-3.5"} ${draggable ? draggableCursor : ""} ${highlighted ? "bg-select-fill" : "hover:bg-hover"}`}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          {showCheckbox ? (
            <span
              aria-hidden="true"
              className={`flex size-5 shrink-0 items-center justify-center rounded-sm border ${chosen ? "border-accent bg-accent text-card" : "border-control-line bg-control"}`}
            >
              {chosen ? <Icon name="check" className="size-3.5" /> : null}
            </span>
          ) : null}
          <OperatingSystemIcon os={os} colour={colour} look="tile" />
          {columns === undefined ? (
            <span className="min-w-0 flex-1">
              {aliasLine}
              <span className="flex min-w-0 items-center gap-1 leading-4">
                <VPNRoute name={vpn} leadsToAddress className="text-2xs" />
                <span title={destination} className="truncate font-mono text-2xs text-ink-faint">{destination}</span>
              </span>
              {tags.length === 0 ? null : <span aria-hidden="true" className="mt-1 flex flex-wrap gap-1">{tagLabels}</span>}
            </span>
          ) : (
            // 最後に接続した日時の列は、いちばん長い書き方（年の付いた英語の日時）が入る幅を残し、狭いときは名前と住所が縮む。
            <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,22rem)_minmax(0,16rem)_minmax(9rem,1fr)] items-center gap-4">
              <span className="flex min-w-0 items-center gap-2">
                {aliasLine}
                {tags.length === 0 ? null : <span aria-hidden="true" className="flex gap-1">{tagLabels}</span>}
              </span>
              <span className="flex min-w-0 items-center gap-1">
                <VPNRoute name={vpn} leadsToAddress />
                <span title={destination} className="truncate text-xs text-ink-muted">{destination}</span>
              </span>
              {columns.lastConnected === null ? null : (
                <span title={columns.lastConnected.label} className="truncate text-xs text-ink-muted">{columns.lastConnected.at}</span>
              )}
            </span>
          )}
        </span>
      </button>
      {menuItems.length === 0 ? null : (
        // マウスでは、乗せているあいだ「…」が行の端に行と同じ地の色で重なる（サイドバーのセッションの行と同じ）。
        // タッチでは「…」の分を空けておく。
        <div className={`absolute right-2 top-1/2 -translate-y-1/2 rounded-md ${highlighted ? "hover-reveal:bg-select-fill" : "hover-reveal:bg-hover"} ${menuOpen ? "opacity-100" : revealOnHover}`}>
          <ActionMenu
            label={t("tree.connectionActions", { alias: host.identity.alias })}
            items={menuItems}
            open={menuOpen}
            onOpenChange={onMenuOpenChange}
            triggerSize="panel"
          />
        </div>
      )}
      <span id={descriptionId} className="sr-only">
        {[duplicateAlias ? t("tree.duplicateAlias") : "", vpn === "" ? "" : t("vpn.routeHint", { name: vpn }), targetFor(host), host.file.path ?? host.file.absolute].filter(Boolean).join(", ")}
      </span>
    </li>
  );
}
