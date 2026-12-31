import { connectionAddress } from "./connectionAddress";

// The one rule for "does this host match what was typed": a case-insensitive
// substring over every field a person might remember the host by. Screens
// differ in which fields they have, not in how they match.
export type HostSearchFields = {
  alias: string;
  group?: string;
  hostName?: string | undefined;
  user?: string | undefined;
  port?: string | undefined;
  path?: string;
  patterns?: readonly string[];
  tags?: readonly string[];
};

export function normalizeHostQuery(raw: string): string {
  return raw.trim().toLocaleLowerCase();
}

export function hostMatchesQuery(fields: HostSearchFields, normalizedQuery: string): boolean {
  if (normalizedQuery === "") return true;
  const { hostName = "", user = "", port = "" } = fields;
  // ポートは、画面に出すアドレス（user@host:port）の一部としてだけ探す。ポートだけを探す値に足すと、どの行にも表示して
  // いない既定の 22 で、すべての接続先が見つかる。
  const address = connectionAddress({ hostName, user, port });
  const candidates = [
    fields.alias, fields.group, hostName, user, address, fields.path,
    ...(fields.patterns ?? []), ...(fields.tags ?? []),
  ];
  return candidates.some((candidate) => candidate !== undefined && candidate.toLocaleLowerCase().includes(normalizedQuery));
}
