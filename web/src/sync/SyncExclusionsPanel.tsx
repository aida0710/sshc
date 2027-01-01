import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DisclosureSummary } from "../ui/DisclosureSummary";
import { failureCode } from "../api/client";
import type { SyncApi, SyncExclusions } from "../api/sync";
import { CodeField } from "../editor/CodeField";
import { useLanguage } from "../i18n/context";
import { DraftSaveBar } from "../ui/DraftSaveBar";
import { hintText, sectionHeading } from "../ui/form";
import { Notice } from "../ui/surface";
import { useAsyncOperation } from "../ui/useAsyncOperation";
import { useRequestGeneration } from "../ui/useRequestGeneration";
import { useToast } from "../ui/useToast";
import { PanelState } from "../ui/PanelState";
import { SearchField } from "../ui/SearchField";

type Props = {
  api: Pick<SyncApi, "syncExclusions" | "saveSyncExclusions">;
  initial?: SyncExclusions;
  // lastSyncedAt は、最後に同期した時刻。受信は .sshcignore も書き換えるので、変わったら読み直す。
  lastSyncedAt?: string | undefined;
  onSaved?: (value: SyncExclusions) => void;
  onDirtyChange?: (dirty: boolean) => void;
  // onDiscardReady receives the function that gives up the changes.
  onDiscardReady?: (discard: (() => void) | null) => void;
};

// RulesChangedSinceRead は、読み込んだあとに .sshcignore が変わっていたので、保存しなかったことを表す。
class RulesChangedSinceRead extends Error {}

function exactPattern(path: string): string {
  const escaped = path.replace(/([\\*?\[\]#!])/g, "\\$1");
  return `/${escaped}`;
}

function appendRule(document: string, rule: string): string {
  if (document === "") return `${rule}\n`;
  return `${document}${document.endsWith("\n") ? "" : "\n"}${rule}\n`;
}

export function SyncExclusionsPanel({ api, initial, lastSyncedAt, onSaved, onDirtyChange, onDiscardReady }: Props) {
  const { t } = useLanguage();
  const showToast = useToast();
  const [view, setView] = useState<SyncExclusions | null>(initial ?? null);
  const [document, setDocument] = useState(initial?.document ?? "");
  // newer は、保存の前に読み直して見つけた、view より新しい内容。変更を破棄するとこれを表示する。
  const [newer, setNewer] = useState<SyncExclusions | null>(null);
  const [search, setSearch] = useState("");
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const reading = useAsyncOperation();
  const saving = useAsyncOperation();
  const reads = useRequestGeneration();

  const changed = view !== null && document !== view.document;
  const latestChanged = useRef(changed);
  latestChanged.current = changed;

  function show(next: SyncExclusions) {
    setView(next);
    setDocument(next.document);
    setNewer(null);
    setOverrides({});
  }

  // refresh は、今の .sshcignore と一覧を読む。変更の途中なら、入力を消さないよう読まない。
  async function refresh() {
    if (changed || reading.busy || saving.busy) return;
    const isCurrent = reads.begin();
    await reading.run(() => api.syncExclusions(), {
      apply: (next) => {
        if (isCurrent() && !latestChanged.current) show(next);
      },
      describe: () => t("sync.exclusions.loadFailed"),
    });
  }
  const latestRefresh = useRef(refresh);
  latestRefresh.current = refresh;
  // まだ一度も開いていなければ、開いたときに読む。
  const loaded = view !== null;
  const latestLoaded = useRef(loaded);
  latestLoaded.current = loaded;
  useEffect(() => {
    if (latestLoaded.current) void latestRefresh.current();
  }, [lastSyncedAt]);

  // What was edited here is given up when the page goes away, so a panel that goes away has no changes.
  useLayoutEffect(() => {
    onDirtyChange?.(changed);
    return () => onDirtyChange?.(false);
  }, [changed, onDirtyChange]);

  function discard() {
    if (view === null) return;
    show(newer ?? view);
    saving.clearError();
  }
  // The page asks to give up the changes when it goes on to another one.
  const latestDiscard = useRef(discard);
  latestDiscard.current = discard;
  useEffect(() => {
    onDiscardReady?.(() => latestDiscard.current());
    return () => onDiscardReady?.(null);
  }, [onDiscardReady]);

  // saveUnlessChanged は、読み込んだあとに .sshcignore が変わっていなければ保存する。保存はファイル全体を置き換えるので、
  // 確かめないと、受信した別のマシンの除外ルールが消え、除外したはずのファイルがまた送信の対象になる。
  async function saveUnlessChanged(shown: SyncExclusions): Promise<SyncExclusions> {
    const current = await api.syncExclusions();
    if (current.document !== shown.document) {
      setNewer(current);
      throw new RulesChangedSinceRead();
    }
    return api.saveSyncExclusions(document);
  }

  function describeSaveFailure(caught: unknown): string {
    if (caught instanceof RulesChangedSinceRead) return t("sync.exclusions.changedSinceRead");
    return t(failureCode(caught) === "sync_ignore_invalid" ? "sync.exclusions.invalid" : "sync.exclusions.saveFailed");
  }

  async function save() {
    if (view === null) return;
    reads.retire();
    await saving.run(() => saveUnlessChanged(view), {
      apply: (next) => {
        show(next);
        showToast(t("draft.saved"), { tone: "success" });
        onSaved?.(next);
      },
      describe: describeSaveFailure,
    });
  }

  const candidates = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase();
    return (view?.candidates ?? []).filter(
      (candidate) =>
        normalized === "" ||
        candidate.path.toLocaleLowerCase().includes(normalized),
    );
  }, [search, view]);
  const ignoredCount = (view?.candidates ?? []).reduce(
    (count, candidate) =>
      count + (overrides[candidate.path] ?? candidate.ignored ? 1 : 0),
    0,
  );
  const sensitiveIgnored = (view?.candidates ?? []).some((candidate) => {
    const ignored = overrides[candidate.path] ?? candidate.ignored;
    return (
      ignored &&
      (candidate.path === "config" ||
        candidate.path.startsWith("connections/") ||
        candidate.path.startsWith("keys/"))
    );
  });

  return (
    <details
      className="border-t border-line pt-4"
      onToggle={(event) => {
        if (event.currentTarget.open) void refresh();
      }}
    >
      <DisclosureSummary>
        <span className={`${sectionHeading} min-w-0 grow`}>{t("sync.exclusions.heading")}</span>
        <span className={hintText}>
          {loaded
            ? t("sync.exclusions.summary", {
                included: (view?.candidates.length ?? 0) - ignoredCount,
                ignored: ignoredCount,
              })
            : t("sync.exclusions.open")}
        </span>
      </DisclosureSummary>
      <div className="flex flex-col gap-4 border-t border-line p-4">
        {reading.busy && !loaded ? (
          <PanelState layout="line" tone="loading" title={t("sync.exclusions.loading")} />
        ) : view === null ? (
          reading.error === "" ? null : <Notice tone="danger">{reading.error}</Notice>
        ) : (
          <>
            <div>
              <p className="text-sm leading-6 text-ink-muted">
                {t("sync.exclusions.hint")}
              </p>
              {view.usingDefaults ? (
                <p className={`mt-1 ${hintText}`}>
                  {t("sync.exclusions.defaults")}
                </p>
              ) : null}
            </div>
            <SearchField label={t("sync.exclusions.search")} value={search} onChange={setSearch} />
            <div className="max-h-64 overflow-auto rounded-md border border-hairline">
              {candidates.length === 0 ? (
                <p className="px-3 py-4 text-sm text-ink-muted">
                  {t("sync.exclusions.empty")}
                </p>
              ) : (
                candidates.map((candidate) => {
                  const ignored =
                    overrides[candidate.path] ?? candidate.ignored;
                  return (
                    <label
                      key={candidate.path}
                      className="flex min-h-10 items-center gap-3 border-t border-hairline px-3 py-2 first:border-t-0 hover:bg-hover"
                    >
                      <input
                        type="checkbox"
                        checked={!ignored}
                        onChange={() => {
                          const nextIgnored = !ignored;
                          setOverrides((current) => ({
                            ...current,
                            [candidate.path]: nextIgnored,
                          }));
                          setDocument((current) =>
                            appendRule(
                              current,
                              `${nextIgnored ? "" : "!"}${exactPattern(candidate.path)}`,
                            ),
                          );
                        }}
                      />
                      <span className="min-w-0 [overflow-wrap:anywhere] font-mono text-xs text-ink">
                        {candidate.path}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
            {sensitiveIgnored ? (
              <Notice tone="danger">
                {t("sync.exclusions.sensitiveWarning")}
              </Notice>
            ) : null}
            <details className="rounded-md border border-hairline bg-surface-subtle">
              <DisclosureSummary className="px-3 py-2 text-sm font-medium text-ink">
                {t("sync.exclusions.advanced")}
              </DisclosureSummary>
              <div className="border-t border-hairline p-3">
                <CodeField
                  label={t("sync.exclusions.rules")}
                  value={document}
                  onChange={setDocument}
                  minLines={12}
                  maxLines={30}
                />
                <p className={`mt-2 ${hintText}`}>
                  {t("sync.exclusions.syntax")}
                </p>
              </div>
            </details>
            <p className={hintText}>{t("sync.exclusions.shared")}</p>
            {changed ? (
              <DraftSaveBar saving={saving.busy} failure={saving.error} onDiscard={discard} onSave={() => void save()} />
            ) : null}
          </>
        )}
      </div>
    </details>
  );
}
