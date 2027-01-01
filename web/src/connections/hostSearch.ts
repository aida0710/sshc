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

// hostSearchTexts は、接続先を探すときに、打った文字と比べる文字列である。
export function hostSearchTexts(fields: HostSearchFields): string[] {
  const { alias, group = "", hostName = "", user = "", port = "", path = "", patterns = [], tags = [] } = fields;
  // ポートは、画面に出すアドレス（user@host:port）の一部としてだけ探す。ポートだけを探す値に足すと、どの行にも表示して
  // いない既定の 22 で、すべての接続先が見つかる。
  const address = connectionAddress({ hostName, user, port });
  return [alias, group, hostName, user, address, path, ...patterns, ...tags];
}

export function hostMatchesQuery(fields: HostSearchFields, normalizedQuery: string): boolean {
  return hostSearchTexts(fields).some((text) => text.toLocaleLowerCase().includes(normalizedQuery));
}
