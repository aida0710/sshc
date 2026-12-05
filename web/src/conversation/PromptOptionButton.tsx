// PromptOptionButton は、Claude Code の問いと許可の確認の選択肢1つのボタンである。Claude Code の画面と同じ番号を添える。
export function PromptOptionButton({ number, label, disabled = false, onClick }: {
  number: number;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className="flex min-h-11 items-center gap-2.5 rounded-md border border-control-line bg-card px-3 py-2 text-left text-ui text-ink hover:bg-hover disabled:opacity-60 disabled:hover:bg-card">
      <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-well text-2xs text-ink-muted">{number}</span>
      <span className="min-w-0 break-words">{label}</span>
    </button>
  );
}
