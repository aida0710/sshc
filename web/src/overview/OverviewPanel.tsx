import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Overview } from "../api/config";
import type { RecentConnectionList } from "../api/recentConnections";
import type { SyncStatus } from "../api/sync";
import { useLanguage } from "../i18n/context";
import { Icon } from "../ui/icons";
import { Button, Notice } from "../ui/surface";
import { PageHeader } from "../ui/page";
import { PageBoard } from "../ui/PageBoard";
import { QuickConnectBrowser } from "./QuickConnectBrowser";
import { HomeMachineSection } from "./dashboard/HomeMachineSection";
import { useTerminalOverview } from "./dashboard/useTerminalOverview";
import { useEngineApis } from "../shell/engineApis";
import { ConnectionStartTiles } from "../connections/ConnectionStartTiles";
import { attentionNoticesOf } from "../connections/noticeKinds";
import { PanelState } from "../ui/PanelState";
import { formatOptionalDateTime } from "../ui/format";
import { useRequestGeneration } from "../ui/useRequestGeneration";
import { useDeletionUndone } from "../undo/useDeletionUndone";

export type OverviewDestination = "Connections" | "Config" | "Sync" | "History";

type OverviewPanelProps = {
  // runTarget is the engine new sessions open on; null is this machine. Home lists that engine's connections, and
  // its foot shows that machine.
  runTarget: string | null;
  loadOverview?: () => Promise<Overview>;
  loadSync?: () => Promise<SyncStatus>;
  loadRecent?: () => Promise<RecentConnectionList>;
  // onConnect opens a session to the connection on the engine new sessions open on, and shows it. It settles once
  // the engine has answered; a failure is said where the terminal's other failures are (the sidebar and a toast).
  onConnect: (alias: string) => Promise<void>;
  onNavigate: (destination: OverviewDestination) => void;
  onNavigateLocation: (location: string) => void;
  onAddConnection: () => void;
  onOpenLocalShell: () => void;
};

export function OverviewPanel({
  runTarget,
  loadOverview: loadOverviewOverride,
  loadSync: loadSyncOverride,
  loadRecent: loadRecentOverride,
  onConnect,
  onNavigate,
  onNavigateLocation,
  onAddConnection,
  onOpenLocalShell,
}: OverviewPanelProps) {
  const { t, locale } = useLanguage();
  const machineOverview = useTerminalOverview(runTarget);
  const { config, recentConnections, sync: syncApi } = useEngineApis();
  const loadOverview = useMemo(() => loadOverviewOverride ?? (() => config.overview()), [loadOverviewOverride, config]);
  const loadRecent = useMemo(() => loadRecentOverride ?? (() => recentConnections.recentConnections()), [loadRecentOverride, recentConnections]);
  const loadSync = useMemo(() => loadSyncOverride ?? (() => syncApi.syncStatus()), [loadSyncOverride, syncApi]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [recent, setRecent] = useState<RecentConnectionList["connections"]>([]);
  const [launching, setLaunching] = useState("");
  const launchPending = useRef(false);
  // 読めなかったことを「無い」と見分けられるように、履歴の失敗は空の一覧とは
  // 別に持つ。SSH設定を読めなかったときは overview を null にする。
  const [listsFailed, setListsFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const reading = useRequestGeneration();

  const readLists = useCallback(async () => {
    const isCurrent = reading.begin();
    const [workspace, remote, history] = await Promise.allSettled([loadOverview(), loadSync(), loadRecent()]);
    if (!isCurrent()) return;
    setOverview(workspace.status === "fulfilled" ? workspace.value : null);
    // 読めなかったときは、前に読んだもの（リモートセッションを替える前のエンジンのものかもしれない）を出さない。
    setSync(remote.status === "fulfilled" ? remote.value : null);
    if (history.status === "fulfilled") setRecent(history.value.connections);
    setListsFailed(history.status === "rejected");
    setLoading(false);
  }, [reading, loadOverview, loadSync, loadRecent]);

  useEffect(() => {
    // Another engine's lists are not this one's: until these are read, Home shows that it is reading.
    setLoading(true);
    void readLists();
    return reading.retire;
  }, [reading, readLists, loadAttempt]);
  // 削除を取り消したあとは、一覧と打った検索の文字を残したまま読み直す。
  useDeletionUndone(readLists);

  function reload() {
    setLoadAttempt((attempt) => attempt + 1);
  }

  const retryButton = <Button onClick={reload}>{t("shell.bootstrapRetry")}</Button>;

  async function connect(alias: string) {
    if (launchPending.current) return;
    launchPending.current = true;
    setLaunching(alias);
    try {
      await onConnect(alias);
    } finally {
      launchPending.current = false;
      setLaunching("");
    }
  }

  // Home counts only what asks the person to fix something, and says where to fix it: problems in the SSH
  // configuration files are shown in SSH Config, notices about connections and group folders in Connections,
  // and changes that stopped partway in History. A note that only explains a connection's values is not counted.
  const configProblems = overview === null
    ? 0
    : overview.diagnostics.filter((item) => item.severity === "error" || item.severity === "warning").length;
  const connectionNotices = overview === null ? 0 : attentionNoticesOf(overview.notices).length;
  const pendingRecovery = overview?.pending?.length ?? 0;
  const attention = configProblems + connectionNotices + pendingRecovery;
  const connectionCount = overview === null ? 0 : overview.hosts.filter((host) => host.identity.alias !== "").length;
  // With no connection yet there is nothing to search, count or manage, and the tiles lead to Sync.
  const noConnections = overview !== null && connectionCount === 0;
  // 接続先を並べている間は、見出しが検索と一緒に、一覧をスクロールしても上に残る。そのため見出しは一覧の側が描く。
  const listing = !loading && overview !== null && !noConnections;

  const heading = (
    <>
      <PageHeader
        title={t("home.heading")}
        headingId="home-heading"
        actions={noConnections ? undefined : (
          <Button className="min-h-10 md:min-h-0" onClick={() => onNavigate("Connections")}>
            {t("home.manageConnections")}
          </Button>
        )}
      />
      {loading || overview === null || !listsFailed ? null : (
        <Notice actions={retryButton}>{t("home.listsLoadFailed")}</Notice>
      )}
    </>
  );

  return (
    <PageBoard wide stretch={noConnections} labelledBy="home-heading" className="flex flex-col gap-[18px]">
      {listing ? null : heading}

      <section aria-label={t("home.quickConnect")} className={noConnections ? "flex flex-1 flex-col" : undefined}>
        {loading ? (
          <PanelState tone="loading" title={t("home.loading")} />
        ) : overview === null ? (
          <PanelState tone="failed" title={t("home.loadFailed")} action={retryButton} />
        ) : noConnections ? (
          <ConnectionStartTiles
            onAddConnection={onAddConnection}
            onOpenConfig={() => onNavigate("Config")}
            onOpenSync={() => onNavigate("Sync")}
            onOpenLocalShell={onOpenLocalShell}
          />
        ) : (
          <QuickConnectBrowser
            heading={heading}
            overview={overview}
            recent={recent}
            launching={launching}
            onConnect={(alias) => void connect(alias)}
            onOpenSettings={onNavigateLocation}
          />
        )}
      </section>

      {attention === 0 ? null : (
        <section aria-label={t("home.attention")}>
          <Notice
            actions={(
              <>
                {configProblems === 0 ? null : <Button small onClick={() => onNavigate("Config")}>{t("home.openConfig")}</Button>}
                {connectionNotices === 0 ? null : <Button small onClick={() => onNavigate("Connections")}>{t("home.openConnectionNotices")}</Button>}
                {pendingRecovery === 0 ? null : <Button small onClick={() => onNavigate("History")}>{t("home.recoverChanges")}</Button>}
              </>
            )}
          >
            <Icon name="warning" className="size-[15px] shrink-0" />
            <div className="min-w-0">
              {configProblems === 0 ? null : <p>{t("home.configProblems", { count: configProblems })}</p>}
              {connectionNotices === 0 ? null : <p>{t("home.connectionNotices", { count: connectionNotices })}</p>}
              {pendingRecovery === 0 ? null : <p>{t("home.pendingRecovery", { count: pendingRecovery })}</p>}
            </div>
          </Notice>
        </section>
      )}

      {/* Before the answer arrives, no status would read as a status that cannot be read. */}
      {noConnections || loading ? null : (
        <section aria-label={t("home.sync")} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3.5 text-xs text-ink-muted">
          <Icon name="sync" className="size-3.5 shrink-0" />
          <p className="min-w-0 flex-1">
            {sync === null
              ? t("home.syncUnavailable")
              : !sync.configured
                ? t("home.syncNotConfigured")
                : sync.synced
                  ? t("home.syncLast", { at: formatOptionalDateTime(sync.lastSyncedAt, locale), count: sync.fileCount ?? 0 })
                  : t("home.syncNever")}
          </p>
          <Button small onClick={() => onNavigate("Sync")}>{t("home.openSync")}</Button>
        </section>
      )}

      <HomeMachineSection overview={machineOverview} runTarget={runTarget} />
    </PageBoard>
  );
}
