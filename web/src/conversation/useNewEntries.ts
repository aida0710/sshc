import { useState } from "react";

type SeenEntries = {
  ids: readonly string[];
  // added は、見ているあいだに会話の終わりへ足された項目である。
  added: ReadonlySet<string>;
};

// afterEntriesChange は、項目が ids に替わったあとの、見た項目を返す。前から知っている最後の項目より後ろを、足された
// 項目とする。初めて読んだ会話、別の会話に替わったとき、前の部分を読み足したときの項目は、足されたものにしない。
function afterEntriesChange(seen: SeenEntries, ids: readonly string[]): SeenEntries {
  const known = new Set(seen.ids);
  const lastKnown = ids.reduce((last, id, index) => (known.has(id) ? index : last), -1);
  if (lastKnown < 0) return { ids, added: new Set() };
  return { ids, added: new Set([...seen.added, ...ids.slice(lastKnown + 1)]) };
}

// useNewEntries は、会話を見ているあいだに終わりへ足された項目かを答える関数を返す。足された項目だけを、短い動きで
// 出すのに使う。
export function useNewEntries(ids: readonly string[]): (id: string) => boolean {
  const [seen, setSeen] = useState<SeenEntries>({ ids, added: new Set() });
  let current = seen;
  if (ids.length !== seen.ids.length || ids.some((id, index) => id !== seen.ids[index])) {
    current = afterEntriesChange(seen, ids);
    setSeen(current);
  }
  return (id) => current.added.has(id);
}
