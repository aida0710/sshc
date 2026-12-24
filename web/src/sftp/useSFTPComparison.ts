import { useSftpTransferManager } from "./useSftpTransferManager";
import { useEngineApis } from "../shell/engineApis";
import { useEffect, useState } from "react";
import { useTranslate } from "../i18n/context";
import { type DirectoryComparison } from "./api";
import type { ComparisonMode } from "./contentToolTypes";
import type { SFTPLocation } from "./sftpLocation";
import { comparisonCopyPlan, type ComparisonSide } from "./comparisonCopyPlan";
import { allDifferencesSelected, differenceToggled } from "./comparisonSelection";
import { ensureRemoteFolder } from "./ensureRemoteFolder";
import { localHostAlias } from "./localHost";
import { sftpProblemText } from "./sftpProblemText";
import { requireSelectionWithinLimit } from "./transferSelectionLimit";

export function useSFTPComparison({ left, right, onCopied }: {
  left: SFTPLocation;
  right: SFTPLocation;
  onCopied: () => void;
}) {
  const sftpTransferManager = useSftpTransferManager();
  const { sftp: { files: sftpApi } } = useEngineApis();
  const t = useTranslate();
  const readOnly = left.alias === localHostAlias || right.alias === localHostAlias;
  const [mode, setMode] = useState<ComparisonMode>("metadata");
  const [view, setView] = useState<{ mode: ComparisonMode; comparison: DirectoryComparison } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(true);
  // copying は、コピー元にしている側。押したほうのボタンだけに回る印を出す。
  const [copying, setCopying] = useState<ComparisonSide | null>(null);
  // confirming は、上書きの確認を出しているコピーの、コピー元の側。
  const [confirming, setConfirming] = useState<ComparisonSide | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setProblem("");
    setView(null);
    setSelected(new Set());
    sftpApi.compareDirectories({ left, right, mode, signal: controller.signal }).then((comparison) => {
      if (controller.signal.aborted) return;
      setView({ mode, comparison });
      setSelected(allDifferencesSelected(comparison));
    }).catch((error) => {
      if (!controller.signal.aborted) setProblem(sftpProblemText(t, error));
    }).finally(() => {
      if (!controller.signal.aborted) setBusy(false);
    });
    return () => controller.abort();
    // Locations are recreated by the workspace; their values identify a request.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [left.alias, left.path, right.alias, right.path, mode, t]);

  const comparison = view?.mode === mode ? view.comparison : null;
  const changes = comparison?.entries.filter((entry) => entry.status !== "same") ?? [];

  const copyPlans = comparison === null || readOnly ? null : {
    left: comparisonCopyPlan({ comparison, selected, from: "left", left, right }),
    right: comparisonCopyPlan({ comparison, selected, from: "right", left, right }),
  };

  function toggle(relativePath: string) {
    if (comparison === null) return;
    setSelected((current) => differenceToggled(comparison, current, relativePath));
  }

  // requestCopy は、コピー先のファイルを置き換えるときは先に確認を出し、置き換えないときはそのまま始める。一度に送れる数を
  // 超えるコピーは、上書きを承認したあとや、フォルダだけを作ったあとで断らないように、ここで断る。
  function requestCopy(from: ComparisonSide) {
    if (copyPlans === null || busy) return;
    const { transfers, overwrittenFiles } = copyPlans[from];
    try {
      requireSelectionWithinLimit(transfers.length);
    } catch (error) {
      setProblem(sftpProblemText(t, error));
      return;
    }
    if (overwrittenFiles.length > 0) setConfirming(from);
    else void copySelectedDifferences(from);
  }

  function confirmOverwrite() {
    if (confirming === null) return;
    setConfirming(null);
    void copySelectedDifferences(confirming);
  }

  async function copySelectedDifferences(from: ComparisonSide) {
    if (copyPlans === null) return;
    const { missingFolders, transfers } = copyPlans[from];
    const target = from === "left" ? right : left;
    setBusy(true);
    setCopying(from);
    setProblem("");
    try {
      for (const folder of missingFolders) await ensureRemoteFolder(sftpApi, target.alias, folder);
      await sftpTransferManager.addRemoteTransfers(transfers, "copy");
      onCopied();
    } catch (error) {
      setProblem(sftpProblemText(t, error));
      setBusy(false);
      setCopying(null);
    }
  }

  return {
    comparison, changes, selected, problem, busy, copying, confirming, copyPlans, readOnly, mode, setMode, toggle,
    requestCopy, confirmOverwrite, cancelOverwrite: () => setConfirming(null),
  };
}
