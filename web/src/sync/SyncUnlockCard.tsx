import type { ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { PasswordField } from "../ui/PasswordField";
import { PageSection } from "../ui/page";
import { Button } from "../ui/surface";

// The bucket credentials sit in the vault, so a locked vault means the
// screen can only ask for the master password.
export function SyncUnlockCard({ master, busy, failure, onMasterChange, onUnlock }: {
  master: string;
  busy: boolean;
  // 解除できなかった理由の知らせ。
  failure: ReactNode;
  onMasterChange: (value: string) => void;
  onUnlock: () => void;
}) {
  const t = useTranslate();
  return (
    <PageSection heading={t("sync.bucketHeading")} hint={t("sync.sealed")}>
      <form onSubmit={(event) => { event.preventDefault(); onUnlock(); }} className="flex max-w-sm flex-col gap-4">
        <PasswordField
          label={t("secrets.master")}
          value={master}
          onChange={onMasterChange}
        />
        <Button
          kind="primary"
          type="submit"
          busy={busy}
          busyLabel={t("busy.unlocking")}
          disabled={master === ""}
          className="self-start"
        >
          {t("secrets.unlock")}
        </Button>
        {failure}
      </form>
    </PageSection>
  );
}
