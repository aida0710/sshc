import type { ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { FieldRow, FieldRowNote } from "../ui/FieldRow";
import { control } from "../ui/form";
import { PageSection } from "../ui/page";
import { Button, Notice } from "../ui/surface";
import type { StartupAssignment } from "./startupAssignment";

const assignLabels: Record<StartupAssignment["kind"], MessageKey> = {
  none: "snippets.setStartup",
  thisSnippet: "snippets.updateStartup",
  otherSnippet: "snippets.replaceStartup",
};

// SnippetStartupSection は、接続先のシェルの準備ができるたびに開いているスニペットを送る割り当ての節である。
// 接続先が変わって止まった割り当ては、どのホストのものかを一覧で見せる。
export function SnippetStartupSection({
  aliases,
  alias,
  assignment,
  assignedAliases,
  unlistedAliases,
  staleAliases,
  sendsSecrets,
  assigning,
  busy,
  failure,
  onAliasChange,
  onAssign,
  onClear,
}: {
  aliases: string[];
  alias: string;
  // assignment は、選んでいる接続先（alias）の今の割り当て。
  assignment: StartupAssignment;
  // assignedAliases は、開いているスニペットを割り当ててある接続先のうち、aliases にあるもの。
  assignedAliases: string[];
  // unlistedAliases は、開いているスニペットを割り当ててあるのに、aliases にない接続先。設定ファイルをsshcの外で編集して
  // 接続先を消すか名前を変えると残る。選択肢に出ないので、ここで解除できるようにする。
  unlistedAliases: string[];
  staleAliases: string[];
  // sendsSecrets は、スニペットにシークレットの変数があるかである。あるときは値が残ることを知らせる。
  sendsSecrets: boolean;
  assigning: boolean;
  // busy は、このページのどれかの操作を待っている間である。終わるまでボタンを止める。
  busy: boolean;
  // failure は、割り当てるか解除するのを断られた理由の知らせである。無ければ null。
  failure: ReactNode;
  onAliasChange: (alias: string) => void;
  onAssign: () => void;
  onClear: (alias: string) => void;
}) {
  const t = useTranslate();
  function warning(): string | undefined {
    if (assignment.kind === "otherSnippet") return t("snippets.startupOther", { name: assignment.name });
    return staleAliases.includes(alias) ? t("snippets.startupStale") : undefined;
  }
  return (
    <PageSection heading={t("snippets.startup")}>
      <div>
        {assignedAliases.length === 0 ? null : (
          <FieldRow label={t("snippets.startupAssigned")} interactiveChildren>
            {/* PCでは、右の欄と同じ高さにして、左の見出しと縦の中心をそろえる。 */}
            <div className="flex items-center lg:min-h-8">
              <AliasList label={t("snippets.startupAssignedHosts")} aliases={assignedAliases} />
            </div>
          </FieldRow>
        )}
        <FieldRow
          label={t("snippets.startupTarget")}
          hint={t(sendsSecrets ? "snippets.startupHintWithSecret" : "snippets.startupHint")}
          warning={warning()}
          interactiveChildren
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <select
              aria-label={t("snippets.startupHost")}
              value={alias}
              onChange={(event) => onAliasChange(event.target.value)}
              className={`${control} font-name sm:w-[220px]`}
            >
              {aliases.map((candidate) => (
                <option key={candidate}>{candidate}</option>
              ))}
            </select>
            <Button busy={assigning} busyLabel={t("busy.setting")} disabled={busy || alias === ""} onClick={onAssign}>
              {t(assignLabels[assignment.kind])}
            </Button>
            {/* ほかのスニペットの割り当ては、そのスニペットの画面でだけ解除できる。 */}
            {assignment.kind !== "thisSnippet" ? null : (
              <button
                type="button"
                disabled={busy}
                className="rounded-md px-2 py-1 text-xs text-ink-muted transition-colors hover:text-ink"
                onClick={() => onClear(alias)}
              >
                {t("snippets.clearStartup")}
              </button>
            )}
          </div>
        </FieldRow>
        {unlistedAliases.length === 0 ? null : (
          <FieldRow label={t("snippets.startupUnlisted")} hint={t("snippets.startupUnlistedHint")} interactiveChildren>
            <ul className="flex flex-col gap-1">
              {unlistedAliases.map((unlisted) => (
                <li key={unlisted} className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 truncate font-name text-sm">{unlisted}</span>
                  <Button small disabled={busy} aria-label={t("snippets.clearStartupOf", { alias: unlisted })} onClick={() => onClear(unlisted)}>
                    {t("snippets.clearStartup")}
                  </Button>
                </li>
              ))}
            </ul>
          </FieldRow>
        )}
        {failure === null ? null : <FieldRowNote>{failure}</FieldRowNote>}
        {staleAliases.length === 0 ? null : (
          <FieldRowNote>
            <Notice compact>{t("snippets.startupStaleCount", { count: staleAliases.length })}</Notice>
            <AliasList label={t("snippets.startupStaleHosts")} aliases={staleAliases} />
          </FieldRowNote>
        )}
      </div>
    </PageSection>
  );
}

function AliasList({ label, aliases }: { label: string; aliases: string[] }) {
  return (
    <ul aria-label={label} className="flex flex-wrap items-center gap-1">
      {aliases.map((alias) => (
        <li key={alias} className="rounded-sm border border-line px-1.5 py-0.5 font-name text-xs text-ink-muted">
          {alias}
        </li>
      ))}
    </ul>
  );
}
