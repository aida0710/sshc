import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { SFTPLocation } from "./sftpLocation";
import { remoteParentOf } from "./sftpSource";
import { getTransferJobChanges } from "./transferJobRouteModel";
import type { ManagedTransferJob } from "./transferManager";
import type { SFTPBrowserModel } from "./useSFTPBrowser";
import type { SFTPSearchModel } from "./useSFTPSearch";
import { useSftpTransferManager } from "./useSftpTransferManager";

// useRefreshAfterTransfers は、バックグラウンドで完了した転送が、ペインの見せている行を変えたら、行を読み直す。
//
// 読み直しは、そのとき読んでいるもの（フォルダの移動、検索）を取り消すので、ペインが何かを読んでいるあいだは待つ。待つ
// あいだに完了した分は、次の1回にまとめる。保存していない編集があるあいだも待つ。
//
// 返す refreshAfterFoldersMade は、転送の前に画面がフォルダを作ったときに呼ぶ。フォルダを作るのは転送ジョブでないので、
// 中にファイルが無いと、作ったフォルダの行が出るきっかけが無い。
export function useRefreshAfterTransfers({ browser, search, dirty }: {
  browser: SFTPBrowserModel;
  search: SFTPSearchModel;
  dirty: boolean;
}) {
  const sftpTransferManager = useSftpTransferManager();
  const jobs = useSyncExternalStore(sftpTransferManager.subscribe, sftpTransferManager.getSnapshot);
  // examinedJobs は、読み直しを済ませたか、読み直しが要らないと分かった、完了したジョブの id。
  const examinedJobs = useRef(new Set<string>());
  const { alias, path, connected } = browser;
  const parentOf = browser.source?.parentOf ?? remoteParentOf;
  const [foldersMadeIn, setFoldersMadeIn] = useState<SFTPLocation | null>(null);
  const waiting = browser.busy || search.searching || dirty;

  // rowHolding は、表示中のフォルダの行のうち、target か、target を中に持つフォルダのパス。表示中のフォルダの外なら null。
  function rowHolding(target: string): string | null {
    let candidate = target;
    while (parentOf(candidate) !== path) {
      if (parentOf(candidate) === candidate) return null;
      candidate = parentOf(candidate);
    }
    return candidate;
  }

  function changesShownRows(job: ManagedTransferJob): boolean {
    const { written, removed } = getTransferJobChanges(job);
    if (removed?.alias === alias && search.covers(removed.path, parentOf)) return true;
    // 検索結果を見せているあいだは、増えた項目のために検索をやり直さない。やり直すと選んだ行が外れ、内容の検索では
    // ファイルの中身をもう一度読む。検索結果を閉じたときに、フォルダの行を読み直す。
    if (search.search !== null || written?.alias !== alias) return false;
    const row = rowHolding(written.path);
    // 深いフォルダへの転送は、途中のフォルダを作っていることがある（比較からのコピー）。その行がまだ無ければ読み直す。
    return row === written.path || (row !== null && !browser.entries.some((entry) => entry.path === row));
  }

  useEffect(() => {
    if (!connected || path === "" || waiting) return;
    const showsDirectory = search.search === null;
    const completed = jobs.filter((job) => job.status === "completed" && !examinedJobs.current.has(job.id));
    const changing = completed.filter(changesShownRows);
    // ほかのフォルダだけを変えたジョブは、そのフォルダへ移るときに一覧を読むので、もう調べない。検索結果を見せている
    // あいだは、表示中のフォルダに増えた項目のジョブを、検索結果を閉じたあとのために残す。
    for (const job of showsDirectory ? completed : changing) examinedJobs.current.add(job.id);
    const foldersMade = showsDirectory && foldersMadeIn?.alias === alias && foldersMadeIn.path === path;
    if (showsDirectory) setFoldersMadeIn(null);
    if (changing.length > 0 || foldersMade) void search.refreshCurrent({ background: true });
    // browser と search は描画のたびに新しいオブジェクトなので、行を決める値だけを見る。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs, foldersMadeIn, alias, path, connected, waiting, search.search]);

  return { refreshAfterFoldersMade: setFoldersMadeIn };
}
