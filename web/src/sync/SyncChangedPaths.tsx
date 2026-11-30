import type { Translate } from "../i18n/context";

type ChangedPaths = { added: readonly string[]; modified: readonly string[]; removed: readonly string[] };

// SyncChangedPaths は、変更を「追加・変更・削除」に分けてパスを並べる。履歴の比較と、方向を変える前に
// 送る変更を見せるダイアログで同じ形にする。並べ方（列の数）は置く場所で決めるので、className で渡す。
export function SyncChangedPaths({ paths, className, t }: { paths: ChangedPaths; className: string; t: Translate }) {
  return (
    <div className={className}>
      {(
        [
          ["added", "sync.historyDiff.added", paths.added, "text-success"],
          ["modified", "sync.historyDiff.modified", paths.modified, "text-notice-ink"],
          ["removed", "sync.historyDiff.removed", paths.removed, "text-danger"],
        ] as const
      ).map(([kind, labelKey, kindPaths, tone]) => (
        <div key={kind} className="min-w-0 rounded-md bg-toolbar p-2">
          <p className={`font-medium ${tone}`}>{t(labelKey, { count: kindPaths.length })}</p>
          <ul className="mt-1 max-h-24 space-y-0.5 overflow-auto font-mono text-2xs text-ink-muted">
            {kindPaths.map((path) => (
              <li key={path} className="[overflow-wrap:anywhere]">
                {path}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
