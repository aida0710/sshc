import type { UpdateJob, UpdateStatus } from "../api/update";
import { readStoredValue, writeStoredValue } from "../ui/browserStorage";
import { localStorageKeys } from "../ui/browserStorageKeys";
import { isUpdateActive } from "./useUpdateStatus";

// The engine keeps reporting the last update job until the next one starts. Its
// progress and result open in a dialog: progress while it runs, and the result
// once per job in this browser.

// shownUpdateResultsLimit は、結果を見せた更新をいくつまで覚えるかである。要るのは、このブラウザが相手にする
// エンジン（クライアントと、リモートセッションに選ぶ接続先）ごとの最後の1つだけなので、ふつうの数より多めにする。
const shownUpdateResultsLimit = 32;

export function readShownUpdateResults(): ReadonlySet<string> {
  const stored = readStoredValue(localStorageKeys.updateShownResults);
  if (stored === null) return new Set();
  try {
    const parsed: unknown = JSON.parse(stored);
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function rememberShownUpdateResult(jobId: string) {
  const others = [...readShownUpdateResults()].filter((id) => id !== jobId);
  writeStoredValue(localStorageKeys.updateShownResults, JSON.stringify([...others, jobId].slice(-shownUpdateResultsLimit)));
}

// updateJobToShow は、ダイアログを開く更新を返す。shownResults は、ページを開いたときに、このブラウザが結果を
// 見せ終えていた更新である。
export function updateJobToShow(status: UpdateStatus, shownResults: ReadonlySet<string>): UpdateJob | undefined {
  const job = status.job;
  if (job === undefined || isUpdateActive(job)) return job;
  if (shownResults.has(job.id)) return undefined;
  // A success for another version means sshc was updated another way since; it is no news.
  if (job.state === "succeeded" && (job.installedVersion ?? job.target) !== status.current) return undefined;
  return job;
}

// A closed progress dialog stays closed until the job finishes; the result opens anew.
export function updateDialogKey(job: UpdateJob): string {
  return `${job.id}:${isUpdateActive(job) ? "progress" : "result"}`;
}
