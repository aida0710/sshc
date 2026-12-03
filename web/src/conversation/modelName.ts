// modelName は、Claude Code が言うモデルの識別子（claude-fable-5-2、claude-opus-5-5-20270101）を、
// 画面に出す名前（Fable 5.2、Opus 5.5）にする。知らない形の識別子は、そのまま返す。
export function modelName(identifier: string): string {
  const parts = identifier.replace(/\[.*\]$/, "").split("-");
  if (parts[0] !== "claude" || parts.length < 3) return identifier;
  // 終わりの8桁は日付で、名前には入れない。
  const named = parts.slice(1).filter((part) => !/^\d{8}$/.test(part));
  const family = named.filter((part) => !/^\d+$/.test(part));
  const version = named.filter((part) => /^\d+$/.test(part));
  if (family.length === 0) return identifier;
  const title = family.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
  return version.length === 0 ? title : `${title} ${version.join(".")}`;
}
