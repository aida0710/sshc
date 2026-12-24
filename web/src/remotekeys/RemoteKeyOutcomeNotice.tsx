import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { Notice } from "../ui/surface";
import type { RemoteKeyRegisterResponse } from "./api";

// RegistrationOutcome は、1台への登録の結果。登録できなかった接続先では error に理由が入る。
export type RegistrationOutcome = {
  alias: string;
  response?: RemoteKeyRegisterResponse;
  error?: string;
};

const outcomeLabels: Record<string, MessageKey> = {
  added: "rk.added",
  already_present: "rk.alreadyPresent",
};

// RemoteKeyOutcomeNotice は、［鍵を登録］の結果を接続先ごとに見せる知らせ。1台だけで断られたときは、理由だけを出す。
export function RemoteKeyOutcomeNotice({ outcomes, onDismiss }: { outcomes: RegistrationOutcome[]; onDismiss: () => void }) {
  const t = useTranslate();
  const [only] = outcomes;
  if (outcomes.length === 1 && only?.error !== undefined) return <Notice tone="danger" onDismiss={onDismiss}>{only.error}</Notice>;
  const failed = outcomes.some((outcome) => outcome.error !== undefined);
  return (
    <Notice
      tone={failed ? "danger" : "success"}
      title={t(failed ? "rk.someRegistrationsFailed" : "rk.finished")}
      onDismiss={failed ? onDismiss : undefined}
    >
      <ul className="mt-1">
        {outcomes.map(({ alias, response, error }) => (
          <li key={alias} className="grid gap-x-3 py-1 sm:grid-cols-[12rem_minmax(0,1fr)]">
            <span className="break-words font-name font-medium text-ink">{alias}</span>
            <div className="min-w-0">
              {response === undefined ? <p className="text-danger">{error}</p> : (
                <>
                  <p>{response.outcome in outcomeLabels ? t(outcomeLabels[response.outcome]!) : response.outcome}</p>
                  {response.stderr ? <pre className="whitespace-pre-wrap break-all">{response.stderr}</pre> : null}
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
    </Notice>
  );
}
