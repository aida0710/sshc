import { Icon } from "./icons";

// BackButton は、画面の中を1つ前へ戻る文字のボタンである。戻る先の代わりに出した画面の、先頭に置く。スマホの組み方で
// ページから一覧へ戻るボタンは、上のバーに出す（PhoneBackButton）。
export function BackButton({ label, onBack }: { label: string; onBack: () => void }) {
  return (
    <button type="button" onClick={onBack} className="inline-flex items-center gap-1 self-start rounded-md px-1.5 py-1 text-xs text-ink-muted hover:bg-hover hover:text-ink">
      <Icon name="chevronLeft" className="size-3.5" />
      {label}
    </button>
  );
}
