// ConfirmedItemList は、確認のダイアログに、対象の名前かパスを1行ずつ並べる。多いときは、この中だけをスクロールする。
export function ConfirmedItemList({ items }: { items: string[] }) {
  return (
    <ul className="max-h-48 space-y-1 overflow-auto">
      {items.map((item) => <li key={item} className="break-all font-name text-ink">{item}</li>)}
    </ul>
  );
}
