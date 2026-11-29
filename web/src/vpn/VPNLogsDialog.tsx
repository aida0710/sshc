import { useCallback, useRef } from "react";
import type { VPNApi } from "../api/vpn";
import { useTranslate } from "../i18n/context";
import { dialogHeading, hintText } from "../ui/form";
import { ModalShell } from "../ui/ModalShell";
import { Button, Notice } from "../ui/surface";
import { useLoad } from "../ui/useLoad";
import { ActionArea } from "../ui/ActionArea";
import { PanelState } from "../ui/PanelState";

// engine がルートを用意した記録と、コンテナの直近の出力を見せる。接続できないときに
// 最初に見る場所で、ユーザーに docker を直接叩かせないためにある。シークレットは engine の
// 側で伏せてある。
export function VPNLogsDialog({
  name,
  api,
  describe,
  onClose,
}: {
  name: string;
  api: VPNApi;
  // describe は、engine の断り方をこの画面の言い方へ直す。
  describe: (error: unknown) => string;
  onClose: () => void;
}) {
  const t = useTranslate();
  const logs = useLoad(useCallback(() => api.vpnLogs(name), [api, name]));
  const lines = logs.state === "loaded" ? logs.value.lines : null;
  const failure = logs.state === "failed" ? describe(logs.error) : "";
  const closeRef = useRef<HTMLButtonElement>(null);

  return (
    <ModalShell
      labelledBy="vpn-logs"
      onDismiss={onClose}
      initialFocusRef={closeRef}
      panelClassName="flex w-full max-w-3xl flex-col gap-3 p-4"
    >
      <div>
        <h2 id="vpn-logs" className={dialogHeading}>
          {t("vpn.logsTitle", { name })}
        </h2>
        <p className={`mt-1 ${hintText}`}>{t("vpn.logsHint")}</p>
      </div>
      {failure !== "" ? (
        <Notice tone="danger">{failure}</Notice>
      ) : lines === null ? (
        <PanelState layout="line" tone="loading" title={t("vpn.logsLoading")} />
      ) : lines.trim() === "" ? (
        <PanelState layout="line" tone="empty" title={t("vpn.logsEmpty")} />
      ) : (
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-surface-subtle p-3 text-xs text-ink">
          {lines}
        </pre>
      )}
      <ActionArea placement="inline">
        <Button ref={closeRef} onClick={onClose}>
          {t("vpn.close")}
        </Button>
      </ActionArea>
    </ModalShell>
  );
}
