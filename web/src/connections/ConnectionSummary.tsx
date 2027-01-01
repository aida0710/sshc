import { useContext } from "react";
import { useTranslate } from "../i18n/context";
import { PageChromeContext } from "../ui/pageChrome";
import { PageChromePortal } from "../ui/PageChromePortal";
import { ActionMenu, type ActionMenuItem } from "../ui/ActionMenu";
import { Button } from "../ui/surface";
import { OperatingSystemIcon } from "../ui/OperatingSystemIcon";
import { summarizeConnection, type ConnectionSavedState } from "./connectionSavedState";
import type { RefreshState } from "./pageState";
import { VPNRoute } from "../vpn/VPNRoute";

type ConnectionSummaryProps = {
  state: ConnectionSavedState;
  dirty: boolean;
  refreshState: RefreshState;
  onConnect: () => void;
  connecting: boolean;
  connectAvailable?: boolean;
  // actions は、見出しの「…」に並べる操作（名前の変更・移動・複製・テキストで編集・削除など）。
  actions: ActionMenuItem[];
};

// ConnectionSummary は、接続エディタの見出しである。名前とアドレス、［接続］、ほかの操作の「…」だけを置く。
// 鍵やパスワードの割り当て（片付けが要る割り当ても）は、基本のタブの認証の節で見る。
export function ConnectionSummary({
  state,
  dirty,
  refreshState,
  onConnect,
  connecting,
  connectAvailable = true,
  actions,
}: ConnectionSummaryProps) {
  const t = useTranslate();
  const summary = summarizeConnection(state);
  const blocked = dirty || refreshState !== "idle";
  const reasonId = `connection-actions-${encodeURIComponent(summary.alias)}`;
  // On a phone the top bar holds ［接続］ and the 「…」, as the page's other actions do (see pageChrome).
  const { phoneActionsSlot } = useContext(PageChromeContext);
  const headerActions = (
    <>
      <Button kind="primary" className="shrink-0" busy={connecting} busyLabel={t("busy.connecting")} disabled={blocked || !connectAvailable} aria-describedby={blocked ? reasonId : undefined} onClick={onConnect}>
        {t("conn.connect")}
      </Button>
      <ActionMenu
        label={t("conn.connectionActions")}
        items={actions}
        triggerSize="panel"
      />
    </>
  );

  // blockedReason は、接続のボタンを止めている理由である。読み直しに失敗したときは、
  // 上に出る失敗の文と再読み込みのボタンに合わせ、読み直し中とは書かない。
  function blockedReason() {
    if (dirty) return t("conn.summaryDraftBlocksActions");
    if (refreshState === "refreshing") return t("conn.summaryRefreshing");
    return t("conn.summaryReloadFirst");
  }

  return (
    <section data-connection-summary aria-labelledby="connection-summary-heading" className="shrink-0">
      <header className="flex items-center gap-2.5">
        <OperatingSystemIcon os={state.detail.metadata.os || state.detail.metadata.detectedOS} look="accentTile" />
        <div className="min-w-0 flex-1">
          {/* 長い接続名は、見分ける所が末尾にあることが多く、スマホでは切れた名前を読む手段が無いので、折り返す。 */}
          <h3 id="connection-summary-heading" className="font-name text-base font-semibold text-ink [overflow-wrap:anywhere]">{summary.alias}</h3>
          <div className="flex min-w-0 items-center gap-1">
            <VPNRoute name={state.detail.metadata.vpn ?? ""} leadsToAddress />
            <p className="truncate font-mono text-xs text-ink-faint" title={summary.endpoint}>{summary.endpoint}</p>
          </div>
        </div>
        {phoneActionsSlot === null ? headerActions : <PageChromePortal slot={phoneActionsSlot}>{headerActions}</PageChromePortal>}
      </header>
      {blocked ? <p id={reasonId} className="mt-3 text-xs text-notice-ink">{blockedReason()}</p> : null}
    </section>
  );
}
