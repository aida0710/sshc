// コマンド検索の、探し方と並べ方。打った語がすべて名前・2行目（接続先では比べない）・検索の語にある項目を、種類の順
// （コマンド、接続先、セッション、ファイル、…）に並べ、同じ種類の中では名前が近いものを先にする（「web」なら、
// orchid-web-01 より web-01 が先）。fallbackSearch が無ければ見つからない項目は、種類によらず、ほかの結果の後ろに並べる。

export type SearchableItem = {
  kind: string;
  // name is what the person calls the item (a connection's alias, a session's title); it decides the order.
  name: string;
  label: string;
  // detail は、行の2行目に出す文。fallbackSearch のある項目では比べない。接続先は2行目にアドレスを出すので、比べると、
  // アドレスだけで見つけた接続先が先に並ぶ。
  detail: string;
  search: string;
  // fallbackSearch は、名前ではない値（接続先のアドレスなど）で探すための語。ここだけで見つけた項目を先に並べると、
  // 名前が打ったとおりのほかの項目を押しのけて、Enter で実行される。
  fallbackSearch?: string;
};

function words(query: string): string[] {
  return query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
}

function found({ label, detail, search, fallbackSearch }: SearchableItem, tokens: string[]): boolean {
  const searchedDetail = fallbackSearch === undefined ? detail : "";
  const haystack = `${label} ${searchedDetail} ${search}`.toLocaleLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

// 語ごとに、名前とアドレスのどちらにあってもよい（「pelican 2222」）ので、fallbackSearch は search に足して比べる。
function foundOnlyByFallback(item: SearchableItem, tokens: string[]): boolean {
  if (item.fallbackSearch === undefined || found(item, tokens)) return false;
  return found({ ...item, search: `${item.search} ${item.fallbackSearch}` }, tokens);
}

// closeness is 0 when the name is what was typed, 1 when it starts with it, 2 when one of its words (split at
// - _ . / and spaces) does, and 3 when the match is elsewhere.
function closeness(item: SearchableItem, typed: string): number {
  const name = item.name.toLocaleLowerCase();
  if (name === typed) return 0;
  if (name.startsWith(typed)) return 1;
  if (name.split(/[-_./\s]+/u).some((part) => part.startsWith(typed))) return 2;
  return 3;
}

export function searchPalette<T extends SearchableItem>(items: readonly T[], query: string): T[] {
  const tokens = words(query);
  if (tokens.length === 0) return [...items];
  const typed = tokens.join(" ");
  const kindOrder = new Map<string, number>();
  for (const item of items) if (!kindOrder.has(item.kind)) kindOrder.set(item.kind, kindOrder.size);
  const byKindAndCloseness = (matches: readonly T[]): T[] => matches
    .map((item, index) => ({ item, index, closeness: closeness(item, typed) }))
    .sort((a, b) => kindOrder.get(a.item.kind)! - kindOrder.get(b.item.kind)! || a.closeness - b.closeness || a.index - b.index)
    .map(({ item }) => item);
  return [
    ...byKindAndCloseness(items.filter((item) => found(item, tokens))),
    ...byKindAndCloseness(items.filter((item) => foundOnlyByFallback(item, tokens))),
  ];
}
