import { useState } from "react";
import { Button, Notice } from "../ui/surface";
import { hintText, sectionHeading, sizedControl } from "../ui/form";
import type { HostEntry, HostMetadata, Metadata } from "../api/config";
import { useTranslate, type Translate } from "../i18n/context";
import { identityKey } from "./connectionBrowser";
import { FoldedNotices } from "./FoldedNotices";

// nameButtonWrapping は、接続名の入ったボタンの文を、枠の幅で折り返す。折り返さないと、長い接続名のボタンが枠から出て、
// 幅の狭いスマホでは押す場所も画面の外に出る。
const nameButtonWrapping = "max-w-full whitespace-normal! text-left [overflow-wrap:anywhere]";

type OrphanPanelProps = {
  metadata: Metadata;
  hosts: HostEntry[];
  // draftOpen は、開いている接続先に保存していない変更があるかである。保存すると開いている接続先を読み直し、打った
  // ものが消えるので、そのあいだは保存を止める。
  draftOpen: boolean;
  // onSave は、orphan の entry 1 件（base）を next に置き換える。next が null なら消す。
  onSave: (base: HostMetadata, next: HostMetadata | null) => void;
  // collapsible なら、見出しと件数の1行に折りたたむ。幅の狭いスマホでは、1件の欄だけで画面の3分の1ほどになり、下の一覧や
  // 編集欄が見えなくなるためである。
  collapsible?: boolean;
};

function describe(entry: HostMetadata, t: Translate): string {
  const parts: string[] = [];
  if (entry.tags !== undefined && entry.tags.length > 0) parts.push(t("orphan.tags", { tags: entry.tags.join(", ") }));
  if (entry.colour !== undefined && entry.colour !== "") parts.push(t("orphan.colour", { colour: entry.colour }));
  return parts.length === 0 ? t("orphan.noSettings") : parts.join(" · ");
}

export function OrphanPanel({ metadata, hosts, draftOpen, onSave, collapsible = false }: OrphanPanelProps) {
  const t = useTranslate();
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [error, setError] = useState("");

  const entries = metadata.hosts ?? [];
  const orphans = entries.filter((entry) => entry.orphan === true);
  if (orphans.length === 0) return null;

  const occupied = new Set(
    entries
      .filter((entry) => entry.orphan !== true)
      .map((entry) => identityKey(entry.identity)),
  );

  // The select's option values are identity keys, so the chosen key maps back
  // to its identity without taking the key apart again.
  const candidateIdentities = new Map(
    hosts
      .filter((host) => host.identity.alias !== "")
      .map((host) => [identityKey(host.identity), host.identity] as const),
  );

  function withoutOrphanFlag(entry: HostMetadata): HostMetadata {
    const { orphan: _orphan, ...rest } = entry;
    return rest;
  }

  function reassociate(entry: HostMetadata) {
    const key = identityKey(entry.identity);
    const chosen = targets[key] ?? "";
    if (chosen === "") {
      setError(t("orphan.chooseTarget"));
      return;
    }
    const target = candidateIdentities.get(chosen);
    if (target === undefined) return;
    if (occupied.has(chosen)) {
      setError(t("orphan.occupied", { alias: target.alias }));
      return;
    }
    setError("");
    onSave(entry, { ...withoutOrphanFlag(entry), identity: { path: target.path, alias: target.alias } });
  }

  function discard(entry: HostMetadata) {
    setError("");
    onSave(entry, null);
  }

  const contents = (
    <>
      <p className={hintText}>{t("orphan.explain")}</p>
      {draftOpen ? <p className="text-xs text-notice-ink">{t("settings.saveOrDiscardFirst")}</p> : null}
      {error === "" ? null : (
        <Notice tone="danger" compact>{error}</Notice>
      )}
      <ul className="overflow-hidden rounded-lg bg-card">
        {orphans.map((entry) => {
          const key = identityKey(entry.identity);
          return (
            <li key={key} className="flex flex-col gap-2 break-words border-t border-hairline p-3 first:border-t-0">
              <p className="text-sm text-ink">
                {t("orphan.entry", { alias: entry.identity.alias, path: entry.identity.path })}
              </p>
              <p className={hintText}>{describe(entry, t)}</p>
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor={`orphan-target-${key}`} className="sr-only">
                  {t("orphan.reassociateWith", { alias: entry.identity.alias })}
                </label>
                <select
                  id={`orphan-target-${key}`}
                  value={targets[key] ?? ""}
                  disabled={draftOpen}
                  onChange={(event) => setTargets({ ...targets, [key]: event.target.value })}
                  className={sizedControl("min-w-48")}
                >
                  <option value="">{t("orphan.reassociatePlaceholder")}</option>
                  {Array.from(candidateIdentities, ([candidateKey, identity]) => (
                    <option key={candidateKey} value={candidateKey}>
                      {t("orphan.entry", { alias: identity.alias, path: identity.path })}
                    </option>
                  ))}
                </select>
                <Button
                  className={nameButtonWrapping}
                  disabled={draftOpen}
                  onClick={() => reassociate(entry)}
                >
                  {t("orphan.reassociate", { alias: entry.identity.alias })}
                </Button>
                <Button kind="danger" className={nameButtonWrapping} disabled={draftOpen} onClick={() => discard(entry)}>
                  {t("orphan.discard", { alias: entry.identity.alias })}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
  if (collapsible) {
    return (
      <FoldedNotices summary={t("orphan.summary", { count: orphans.length })}>
        <div className="flex flex-col gap-3">{contents}</div>
      </FoldedNotices>
    );
  }
  return (
    <section aria-labelledby="orphan-heading" className="flex flex-col gap-3 rounded-inset border border-notice-line bg-notice p-4">
      <h3 id="orphan-heading" className={sectionHeading}>
        {t("orphan.heading")}
      </h3>
      {contents}
    </section>
  );
}
