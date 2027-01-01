import { useEffect, useRef, useSyncExternalStore } from "react";
import { localParentOf, remoteParentOf } from "./sftpSource";
import type { ManagedTransferJob } from "./transferManager";
import type { SFTPBrowserModel } from "./useSFTPBrowser";
import type { SFTPSearchModel } from "./useSFTPSearch";
import { useSftpTransferManager } from "./useSftpTransferManager";

// useRefreshAfterTransfers は、バックグラウンドで完了した転送が、ペインの見せている行を変えたら、行を読み直す。
//
// 読み直しは、そのとき読んでいるもの（フォルダの移動、検索）を取り消すので、ペインが何かを読んでいるあいだは待つ。待つ
// あいだに完了した分は、次の1回にまとめる。保存していない編集があるあいだも待つ。
export function useRefreshAfterTransfers({ browser, search, dirty }: {
  browser: SFTPBrowserModel;
  search: SFTPSearchModel;
  dirty: boolean;
}) {
  const sftpTransferManager = useSftpTransferManager();
  const jobs = useSyncExternalStore(sftpTransferManager.subscribe, sftpTransferManager.getSnapshot);
  const refreshedJobs = useRef(new Set<string>());
  const { alias, path, connected } = browser;
  const local = browser.source?.local === true;
  const waiting = browser.busy || search.searching || dirty;

  function changesShownRows(job: ManagedTransferJob): boolean {
    if (job.operation === "delete") return job.alias === alias && search.covers(job.remotePath, remoteParentOf);
    // 検索結果を見せているあいだは、増えた項目のために検索をやり直さない。やり直すと選んだ行が外れ、内容の検索では
    // ファイルの中身をもう一度読む。検索結果を閉じたときに、フォルダの行を読み直す。
    if (search.search !== null) return false;
    return local
      ? job.operation === "get" && localParentOf(job.remotePath) === path
      : (job.direction === "upload" || job.operation === "put") && job.alias === alias && remoteParentOf(job.remotePath) === path;
  }

  useEffect(() => {
    if (!connected || path === "" || waiting) return;
    const completed = jobs.filter((job) => job.status === "completed" && !refreshedJobs.current.has(job.id) && changesShownRows(job));
    if (completed.length === 0) return;
    for (const job of completed) refreshedJobs.current.add(job.id);
    void search.refreshCurrent({ background: true });
    // browser と search は描画のたびに新しいオブジェクトなので、行を決める値だけを見る。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs, alias, path, connected, local, waiting, search.search]);
}
