import { useTranslate } from "../i18n/context";
import { compatibilityNumberText } from "./RunTargetCompatibilityChange";

// VersionCard は、互換でない2つの sshc を並べるときの片方。バージョンと、分かっていればリモートセッションの互換の
// 番号を出す。differs は、更新が要るほう（古いほう）の印。
export function VersionCard({ label, version, compatibility, differs }: {
  label: string;
  version: string;
  compatibility: number | undefined;
  differs: boolean;
}) {
  const t = useTranslate();
  return (
    <div className="min-w-0 rounded-md border border-line px-3 py-2">
      <p className="truncate text-xs text-ink-muted">{label}</p>
      <p className={`truncate font-mono text-sm ${differs ? "text-danger" : "text-ink"}`}>{version}</p>
      {compatibility === undefined ? null : (
        <p className="truncate text-xs text-ink-muted">{t("runTarget.compatibilityOf", { number: compatibilityNumberText(t, compatibility) })}</p>
      )}
    </div>
  );
}
