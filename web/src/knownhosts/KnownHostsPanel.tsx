import { Tag } from "../ui/Tag";
import { useEffect, useState } from "react";
import { useTranslate, type Translate } from "../i18n/context";
import { failureCode } from "../api/client";
import type { KnownHostCandidate, KnownHostEntry, KnownHostsApi, KnownHostsResponse } from "../api/knownHosts";
import { useEngineApis } from "../shell/engineApis";
import {
  CheckboxField,
  Field,
  control,
  tableCell,
  tableHeadCell,
  tableHeadRow,
} from "../ui/form";
import { ActionMenu, revealOnHover } from "../ui/ActionMenu";
import { belowSmallWidthQuery, mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { EmptyState } from "../ui/EmptyState";
import { Icon } from "../ui/icons";
import { Button, Notice } from "../ui/surface";
import { PageHeader, PageSection, PageStateFrame, SummaryStat, SummaryStats } from "../ui/page";
import { SortableTableHeader } from "../ui/tableSort";
import { useTableSort, type SortValue } from "../ui/useTableSort";
import { ActionArea } from "../ui/ActionArea";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { PanelState } from "../ui/PanelState";
import { usePendingAction } from "../ui/usePendingAction";
import { useRequestGeneration } from "../ui/useRequestGeneration";
import { useToast } from "../ui/useToast";
import { asciiTextEntry } from "../ui/softKeyboard";
import { KnownHostMarkerTag } from "./KnownHostMarkerTag";
import { isRevokedKey } from "./knownHostMarker";

// 出すのは、画面が相手にしているエンジンの known_hosts である（useEngineApis）。エンジンを替えるとパネルごと作り直す
// （sections.tsx の key）ので、前のエンジンの一覧をほかのエンジンのものとして出すことはない。
type KnownHostsPanelProps = {
  api?: KnownHostsApi;
};
// A key type is one word, so it keeps its line. A fingerprint keeps its line once the window is wide enough for it
// beside the host (50 letters), so that it reads as one value, and otherwise breaks wherever it has to.
const keyTypeCell = "whitespace-nowrap font-mono text-xs text-ink-muted";
const fingerprintCell = "break-all font-mono text-xs text-ink-muted xl:whitespace-nowrap xl:break-normal";

type CandidateSort = "host" | "type" | "fingerprint" | "trust";
type TrustedSort = Exclude<CandidateSort, "trust">;
// KnownHostsAction は、相手のホストか known_hosts の書き込みを待つ操作である。押したボタンに
// 回転の印を出し、待つ間はもう一方も始めない。
type KnownHostsAction = "scan" | "addToKnownHosts";

// The engine answers with the file's absolute path, which a delete sends back to bind the action to the file. On
// screen it is named as every page names a file under ~/.ssh: the app's private folder means nothing on a phone.
const knownHostsShownPath = "~/.ssh/known_hosts";

// sshc neither reads nor writes ~/.ssh/known_hosts through a symbolic link, so
// every operation on the file fails the same way. That message says why and that
// ssh, which follows the link, can still add a host's key. Any other failure keeps
// the message of the operation that failed.
function failureMessage(t: Translate, failure: unknown, otherwise: string): string {
  return failureCode(failure) === "known_hosts_symlink" ? t("kh.symlink") : otherwise;
}

export function KnownHostsPanel({ api: apiOverride }: KnownHostsPanelProps) {
  const t = useTranslate();
  const engineApi = useEngineApis().knownHosts;
  const api = apiOverride ?? engineApi;
  const [query, setQuery] = useState("");
  const [listing, setListing] = useState<KnownHostsResponse | null>(null);
  const [pending, setPending] = useState<KnownHostEntry | null>(null);
  const [scanHost, setScanHost] = useState("");
  // スキャンの結果には、身元を証明しないという注意を必ず添える。文は engine の英語の
  // notice ではなく、画面の言語で出す。
  const [scanned, setScanned] = useState(false);
  const [candidates, setCandidates] = useState<KnownHostCandidate[]>([]);
  const action = usePendingAction<KnownHostsAction>();
  const [adding, setAdding] = useState<KnownHostCandidate | null>(null);
  const [expectedFingerprint, setExpectedFingerprint] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  // 追加と削除の結果は、確かめる欄やダイアログを閉じたあとに出すので、トーストで知らせる。
  const showToast = useToast();
  const [error, setError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  // firstListingAnswered は、開いたときの一覧の読み込みが答えた（読めた、または読めなかった）
  // ことを表す。error はスキャンや検索を始めるたびに消えるので、読み込み中かどうかには使えない。
  const [firstListingAnswered, setFirstListingAnswered] = useState(false);
  const candidateSort = useTableSort<CandidateSort>("host");
  const trustedSort = useTableSort<TrustedSort>("host");
  // Below sm the three columns of trusted keys do not fit, so each key is a two-line row instead.
  const narrowList = useMediaQuery(belowSmallWidthQuery);
  const compact = useMediaQuery(mobileViewportQuery);
  // The two-line row a narrow screen has opened to show the whole host and fingerprint.
  const [openedEntry, setOpenedEntry] = useState<string | null>(null);

  // The search runs on every keystroke, and answers can arrive out of order:
  // only the answer to the latest query may replace the listing.
  const listingRequests = useRequestGeneration();

  useEffect(() => {
    const isCurrent = listingRequests.begin();
    void api
      .knownHosts("")
      .then((result) => {
        if (isCurrent()) setListing(result);
      })
      .catch((failure: unknown) => {
        if (isCurrent()) setError(failureMessage(t, failure, t("kh.unreadable")));
      })
      .finally(() => {
        if (isCurrent()) setFirstListingAnswered(true);
      });
    return listingRequests.retire;
  }, [api, listingRequests, t]);

  async function search(next: string) {
    const isCurrent = listingRequests.begin();
    setError("");
    try {
      const result = await api.knownHosts(next);
      if (isCurrent()) setListing(result);
    } catch (failure) {
      if (isCurrent()) setError(failureMessage(t, failure, t("kh.unreadable")));
    }
  }

  // 削除の失敗は確認ダイアログの中に出し、ダイアログは開いたままにする。
  async function confirmDelete() {
    if (!pending || !listing) return;
    setDeleteError("");
    const removed = await api
      .deleteKnownHosts([{ line: pending.line, digest: pending.digest }], listing.path)
      .catch((failure: unknown) => {
        setDeleteError(failureMessage(t, failure, t("kh.removeFailed")));
        return null;
      });
    if (removed === null) {
      return;
    }
    showToast(t("kh.removed"), { tone: "success" });
    setPending(null);
    await search(query);
  }

  async function scan() {
    await action.start("scan", async () => {
      setError("");
      try {
        const result = await api.scanKnownHosts(scanHost, 22);
        setScanned(true);
        setCandidates(result.candidates);
      } catch {
        setError(t("kh.scanFailed"));
      }
    });
  }

  function resetAdd() {
    setExpectedFingerprint("");
    setAcknowledged(false);
  }

  function openAdd(candidate: KnownHostCandidate) {
    resetAdd();
    setAdding(candidate);
  }

  function closeAdd() {
    resetAdd();
    setAdding(null);
  }

  async function confirmAdd() {
    if (!adding) return;
    const candidate = adding;
    const typed = expectedFingerprint.trim();
    if (typed !== "" && typed !== candidate.fingerprint) {
      setError(t("kh.fingerprintMismatch", { typed, scanned: candidate.fingerprint }));
      return;
    }
    await action.start("addToKnownHosts", async () => {
      setError("");
      try {
        await api.addKnownHost(
          { host: candidate.host, port: candidate.port, keyType: candidate.keyType, key: candidate.key },
          typed,
          acknowledged,
        );
        showToast(t("kh.added", { host: candidate.host }), { tone: "success" });
        closeAdd();
        await search(query);
      } catch (failure) {
        setError(failureMessage(t, failure, t("kh.addFailed")));
        closeAdd();
      }
    });
  }

  const provenOrAcknowledged = expectedFingerprint.trim() !== "" || acknowledged;
  // スキャンで見つけた鍵は、どれもまだ確かめていない。
  const candidateTrustText = t("kh.unverified");
  const candidateSortValue = (candidate: KnownHostCandidate, column: CandidateSort): SortValue => {
    switch (column) {
      case "host": return candidate.host;
      case "type": return candidate.keyType;
      case "fingerprint": return candidate.fingerprint;
      case "trust": return candidateTrustText;
    }
  };
  // A hashed entry cannot be read back, but the engine names the saved connections whose key it holds.
  const trustedHostText = (entry: KnownHostEntry) => {
    if (!entry.hashed) return entry.hosts.join(", ");
    const aliases = entry.aliases ?? [];
    return aliases.length === 0 ? t("kh.hashed") : t("kh.hashedFor", { aliases: aliases.join(", ") });
  };
  const trustedSortValue = (entry: KnownHostEntry, column: TrustedSort): SortValue => {
    switch (column) {
      case "host": return trustedHostText(entry);
      case "type": return entry.keyType;
      case "fingerprint": return entry.fingerprint;
    }
  };
  const displayedCandidates = candidateSort.sorted(candidates, candidateSortValue);
  const displayedEntries = trustedSort.sorted(listing?.entries ?? [], trustedSortValue);

  // 最初の一覧が届くまでは、件数を「0」と言わない。
  if (!firstListingAnswered) {
    return (
      <PageStateFrame title={t("kh.heading")}>
        <PanelState tone="loading" title={t("kh.loading")} />
      </PageStateFrame>
    );
  }

  const scanHostField = (layout: string) => (
    <input {...asciiTextEntry}
      aria-label={t("kh.hostToScan")}
      placeholder={t("kh.hostToScan")}
      value={scanHost}
      onChange={(event) => setScanHost(event.target.value)}
      className={`${control} ${layout}`}
    />
  );
  const scanButton = (layout: string) => (
    <Button kind="primary" className={layout} busy={action.running === "scan"} busyLabel={t("busy.scanning")} disabled={action.running !== null} onClick={() => void scan()}>
      {t("kh.scan")}
    </Button>
  );

  // Nothing is trusted yet and no scan is under way: scanning is the one thing to do here. The moment a scan
  // answers, the page takes its usual shape so that its results have a place.
  const nothingTrusted = listing !== null && listing.entries.length === 0 && !scanned && candidates.length === 0;
  if (nothingTrusted) {
    return (
      <section aria-label={t("kh.heading")} className="flex flex-1 flex-col gap-[22px]">
        <PageHeader title={t("kh.heading")} />
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <div className="flex flex-1">
          <EmptyState
            icon="knownHosts"
            title={t("kh.emptyHeading")}
            detail={t("kh.emptyDetail")}
            action={(
              <div className={`mt-1 flex w-full gap-2 ${compact ? "flex-col" : ""}`}>
                {scanHostField("min-w-0 flex-1")}
                {scanButton(compact ? "w-full" : "")}
              </div>
            )}
          />
        </div>
      </section>
    );
  }

  return (
    <section aria-label={t("kh.heading")} className="flex flex-col gap-[22px]">
      <PageHeader title={t("kh.heading")} />
      {/* 読めなかった known_hosts の件数は分からないので、件数の欄ごと出さない。 */}
      {listing === null ? null : (
        <SummaryStats>
          <SummaryStat label={t("kh.metricEntries")} value={listing.entries.filter((entry) => !isRevokedKey(entry)).length} />
          <SummaryStat label={t("kh.metricHashed")} value={listing.entries.filter((entry) => entry.hashed).length} />
          {candidates.length === 0 ? null : <SummaryStat label={t("kh.metricCandidates")} value={candidates.length} attention />}
        </SummaryStats>
      )}

      {error ? <Notice tone="danger">{error}</Notice> : null}

      <PageSection heading={t("kh.scanHeading")} headingId="known-hosts-scan-heading" hint={t("kh.scanHint")}>
        <div className="flex flex-wrap items-center gap-2">
          {scanHostField("sm:max-w-[360px]")}
          {scanButton("")}
        </div>

        {scanned ? <div className="mt-3"><Notice compact live={false}>{t("kh.unverifiedNotice")}</Notice></div> : null}
        {candidates.length > 0 ? (
          narrowList ? (
            <ul aria-label={t("kh.scanCandidates")} className="mt-3 flex flex-col">
              {displayedCandidates.map((candidate) => (
                <li key={`${candidate.host}-${candidate.fingerprint}`} className="flex items-center gap-3 border-b border-line py-2 last:border-b-0">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm [overflow-wrap:anywhere]">{candidate.host}</span>
                    <span className="mt-0.5 block font-mono text-xs text-ink-muted">{candidate.keyType}</span>
                    <span className="mt-0.5 block break-all font-mono text-xs text-ink-muted">{candidate.fingerprint}</span>
                    <span className="mt-1 block"><Tag tone="warn">{candidateTrustText}</Tag></span>
                  </span>
                  <Button onClick={() => openAdd(candidate)}>{t("kh.add")}</Button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-3">
              <table className="w-full text-ui">
                <caption className="mb-2 text-left text-xs text-ink-faint">{t("kh.scanCandidates")}</caption>
                <thead>
                  <tr className={tableHeadRow}>
                    <SortableTableHeader column="host" {...candidateSort.headerProps} className={tableHeadCell}>{t("kh.columnHost")}</SortableTableHeader>
                    <SortableTableHeader column="type" {...candidateSort.headerProps} className={tableHeadCell}>{t("kh.columnType")}</SortableTableHeader>
                    <SortableTableHeader column="fingerprint" {...candidateSort.headerProps} className={tableHeadCell}>{t("kh.columnFingerprint")}</SortableTableHeader>
                    <SortableTableHeader column="trust" {...candidateSort.headerProps} className={tableHeadCell}>{t("kh.columnTrust")}</SortableTableHeader>
                    <th scope="col" className={tableHeadCell}><span className="sr-only">{t("kh.columnActions")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {displayedCandidates.map((candidate) => (
                    <tr key={`${candidate.host}-${candidate.fingerprint}`} className="border-b border-line last:border-b-0">
                      <td className={`${tableCell} [overflow-wrap:anywhere]`}>{candidate.host}</td>
                      <td className={`${tableCell} ${keyTypeCell}`}>{candidate.keyType}</td>
                      <td className={`${tableCell} ${fingerprintCell}`}>{candidate.fingerprint}</td>
                      <td className={tableCell}><Tag tone="warn">{candidateTrustText}</Tag></td>
                      <td className={`${tableCell} text-right`}>
                        <Button onClick={() => openAdd(candidate)}>{t("kh.add")}</Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}

        {adding ? (
          <div className="mt-3 flex flex-col gap-3 rounded-inset bg-notice p-4 text-sm">
            <div>
              <h4 className="font-semibold text-ink">{t("kh.addHeading")}</h4>
              <p className="text-ink-muted">{t("kh.addExplain", { host: adding.host })}</p>
              <p className="break-all font-mono text-xs text-ink-muted">
                {adding.keyType} · {adding.fingerprint}
              </p>
            </div>
            <Field label={t("kh.expectedFingerprint")}>
              <input {...asciiTextEntry}
                value={expectedFingerprint}
                onChange={(event) => setExpectedFingerprint(event.target.value)}
                className={control}
              />
            </Field>
            <CheckboxField
              label={t("kh.acknowledge")}
              checked={acknowledged}
              onChange={setAcknowledged}
            />
            <ActionArea placement="inline">
              <Button disabled={action.running === "addToKnownHosts"} onClick={closeAdd}>
                {t("kh.cancel")}
              </Button>
              <Button
                kind="primary"
                busy={action.running === "addToKnownHosts"}
                busyLabel={t("busy.adding")}
                disabled={!provenOrAcknowledged || action.running !== null}
                onClick={() => void confirmAdd()}
              >
                {t("kh.addToKnownHosts")}
              </Button>
            </ActionArea>
          </div>
        ) : null}
      </PageSection>

      <PageSection
        heading={t("kh.trustedHeading")}
        headingId="known-hosts-trusted-heading"
        meta={knownHostsShownPath}
        actions={(
          <span className="relative block w-full sm:w-60">
            <Icon name="search" className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-faint" />
            <input
              aria-label={t("kh.search")}
              placeholder={t("kh.search")}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                void search(event.target.value);
              }}
              className={`${control} pl-8`}
            />
          </span>
        )}
      >
        {listing === null ? null : narrowList ? (
          <ul aria-label={knownHostsShownPath} className="flex flex-col">
            {displayedEntries.map((item) => {
              const key = `${item.line}-${item.digest}`;
              const opened = openedEntry === key;
              const host = trustedHostText(item);
              return (
                <li key={key} className="flex items-center gap-1 border-b border-line last:border-b-0">
                  {/* One line for the host and its key type, one for the fingerprint; a tap shows them whole. */}
                  <button
                    type="button"
                    aria-expanded={opened}
                    onClick={() => setOpenedEntry(opened ? null : key)}
                    className="min-w-0 flex-1 py-2 text-left"
                  >
                    <span className="flex items-baseline gap-2">
                      <span title={host} className={`min-w-0 flex-1 text-sm ${opened ? "[overflow-wrap:anywhere]" : "truncate"}`}>{host}</span>
                      <span className="shrink-0 font-mono text-xs text-ink-muted">{item.keyType}</span>
                    </span>
                    <span className="mt-0.5 flex items-center gap-2">
                      <KnownHostMarkerTag entry={item} />
                      <span title={item.fingerprint} className={`min-w-0 font-mono text-xs text-ink-muted ${opened ? "break-all" : "truncate"}`}>{item.fingerprint}</span>
                    </span>
                  </button>
                  <ActionMenu
                    label={t("kh.entryActions", { host })}
                    triggerSize="bar"
                    items={[{
                      label: t("kh.delete"),
                      tone: "danger",
                      onSelect: () => {
                        setDeleteError("");
                        setPending(item);
                      },
                    }]}
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <table className="w-full text-ui">
            <caption className="sr-only">{knownHostsShownPath}</caption>
            <thead>
              <tr className={tableHeadRow}>
                <SortableTableHeader column="host" {...trustedSort.headerProps} className={tableHeadCell}>{t("kh.columnHost")}</SortableTableHeader>
                <SortableTableHeader column="type" {...trustedSort.headerProps} className={tableHeadCell}>{t("kh.columnType")}</SortableTableHeader>
                <SortableTableHeader column="fingerprint" {...trustedSort.headerProps} className={tableHeadCell}>{t("kh.columnFingerprint")}</SortableTableHeader>
                <th scope="col" className={tableHeadCell}><span className="sr-only">{t("kh.columnActions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {displayedEntries.map((item) => (
                <tr key={`${item.line}-${item.digest}`} className="group/row border-b border-line last:border-b-0 hover:bg-hover">
                  <td className={tableCell}>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="[overflow-wrap:anywhere]">{trustedHostText(item)}</span>
                      <KnownHostMarkerTag entry={item} />
                    </span>
                  </td>
                  <td className={`${tableCell} ${keyTypeCell}`}>{item.keyType}</td>
                  <td className={`${tableCell} ${fingerprintCell}`}>{item.fingerprint}</td>
                  <td className={`${tableCell} text-right`}>
                    {/* Removing is offered on the row under the pointer (always on touch), in red words only. */}
                    <Button
                      kind="dangerText"
                      className={revealOnHover}
                      onClick={() => {
                        setDeleteError("");
                        setPending(item);
                      }}
                    >
                      {t("kh.delete")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </PageSection>
      {pending === null ? null : (
        <ConfirmDialog
          id="known-host-delete-heading"
          heading={t("kh.delete")}
          body={(
            <>
              <p className="text-sm text-ink-muted">{t("kh.confirmRemove", { line: pending.line, fingerprint: pending.fingerprint })}</p>
              {isRevokedKey(pending) ? <Notice compact live={false}>{t("kh.confirmRemoveRevoked")}</Notice> : null}
            </>
          )}
          confirmLabel={t("kh.confirmDelete")}
          busyLabel={t("busy.deleting")}
          cancelLabel={t("kh.cancel")}
          onConfirm={confirmDelete}
          onCancel={() => setPending(null)}
          error={deleteError}
        />
      )}
    </section>
  );
}
