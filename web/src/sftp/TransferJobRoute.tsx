import { useTranslate } from "../i18n/context";
import { connectionName } from "./connectionName";
import { getDisplayedTransferOperation, transferOperationLabelKeys } from "./displayedTransferOperation";
import type { ManagedTransferJob } from "./transferManager";
import { getTransferJobRoute, type TransferEndpoint } from "./transferJobRouteModel";

export function TransferJobRoute({ job, compact = false }: { job: ManagedTransferJob; compact?: boolean }) {
  const t = useTranslate();
  const { source, destination } = getTransferJobRoute(job);
  function endpointLabel(endpoint: TransferEndpoint): string {
    const alias = "browser" in endpoint
      ? t(endpoint.browser === "source" ? "sftp.manager.browserSource" : "sftp.manager.browserDestination")
      : connectionName(t, endpoint.alias);
    return compact || endpoint.path === "" ? alias : `${alias}:${endpoint.path}`;
  }
  const operation = t(transferOperationLabelKeys[getDisplayedTransferOperation(job)]);
  return (
    <span title={compact ? `${endpointLabel(source)}${destination === null ? "" : ` → ${endpointLabel(destination)}`}` : undefined} className={`block min-w-0 text-xs text-ink-muted ${compact ? "truncate" : "break-all"}`}>
      {compact ? <span className="mr-2">{operation}</span> : null}
      <span className={compact ? "" : "font-mono"}>{endpointLabel(source)}{destination === null ? "" : ` → ${endpointLabel(destination)}`}</span>
    </span>
  );
}
