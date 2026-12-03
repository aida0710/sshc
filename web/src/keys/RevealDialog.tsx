import { useRef, useState } from "react";
import { MoreDetails } from "../ui/MoreDetails";
import { CopyButton } from "../ui/CopyButton";
import { useTranslate } from "../i18n/context";
import type { KeysApi } from "./api";
import { ModalShell } from "../ui/ModalShell";
import { Button, Notice } from "../ui/surface";
import { ActionArea } from "../ui/ActionArea";
import { PanelState } from "../ui/PanelState";

type RevealDialogProps = {
  keyId: string;
  relativePath: string;
  api: Pick<KeysApi, "reveal">;
  onClose: () => void;
};

type DialogState = "confirm" | "loading" | "shown" | "error";

export function RevealDialog({ keyId, relativePath, api, onClose }: RevealDialogProps) {
  const t = useTranslate();
  const [state, setState] = useState<DialogState>("confirm");
  const [material, setMaterial] = useState("");
  const showButton = useRef<HTMLButtonElement>(null);

  function close() {
    setMaterial("");
    setState("confirm");
    onClose();
  }

  async function confirm() {
    setState("loading");
    try {
      const response = await api.reveal(keyId);
      setMaterial(response.privateKey);
      setState("shown");
    } catch {
      setMaterial("");
      setState("error");
    }
  }

  return (
    <ModalShell
      labelledBy="reveal-heading"
      onDismiss={close}
      initialFocusRef={showButton}
      panelClassName="w-full max-w-2xl p-4 sm:p-5"
    >
      <h3 id="reveal-heading" className="font-medium">
        {t("reveal.heading", { path: relativePath })}
      </h3>
      {state === "confirm" && (
        <>
          <div className="mt-3"><Notice live={false}>{t("reveal.warning")}</Notice></div>
          <MoreDetails className="mt-2">{t("reveal.warningMore")}</MoreDetails>
        </>
      )}
      {state === "loading" && (
        <PanelState layout="line" tone="loading" title={t("reveal.requesting")} className="mt-2" />
      )}
      {state === "shown" && (
        <>
          <pre aria-label={t("reveal.privateKeyLabel")} className="mt-4 overflow-x-auto rounded-md bg-canvas p-4 text-xs">
            {material}
          </pre>

          <div className="mt-2">
            <CopyButton value={material} labelKey="copy.privateKey" />
          </div>
        </>
      )}
      {state === "error" && (
        <div className="mt-2">
          <Notice tone="danger">{t("reveal.failed")}</Notice>
        </div>
      )}
      {/* 確かめる間は、確認のダイアログと同じく［閉じる］［秘密鍵を表示］を1つの行に並べる。 */}
      <ActionArea placement="inline" className="mt-4">
        <Button onClick={close}>
          {t("reveal.close")}
        </Button>
        {state === "confirm" ? (
          <Button ref={showButton} onClick={() => void confirm()}>
            {t("reveal.show")}
          </Button>
        ) : null}
      </ActionArea>
    </ModalShell>
  );
}
