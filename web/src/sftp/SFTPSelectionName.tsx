// SFTPSelectionName は、PC の選択の帯に出す、選んだものの名前か件数。帯は折り返さないので、ペインが狭いと名前を切る。
// どこまで切ってよいかは、帯に並ぶものが決める（className の min-w-*）。
export function SFTPSelectionName({ label, className }: { label: string; className: string }) {
  return <span title={label} className={`grow truncate text-xs font-medium text-ink ${className}`}>{label}</span>;
}
