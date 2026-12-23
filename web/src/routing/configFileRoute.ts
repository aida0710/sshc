import { sectionPath } from "./sectionRoute";
import type { BrowserLocation } from "./useSectionRoute";

// ConfigFileTarget は、SSH Config の画面で開いているもの。URL に入れて、開くたびに履歴に1つ積むので、スマホで一覧の
// 代わりに出しているときも、「戻る」で一覧に戻れる。path は ~/.ssh からの相対パスである。
export type ConfigFileTarget = { kind: "list" } | { kind: "file"; path: string } | { kind: "createFile" };

const fileKey = "file";
const createKey = "create";

export function parseConfigFileLocation(location: BrowserLocation): ConfigFileTarget {
  const query = new URLSearchParams(location.search);
  const path = query.get(fileKey);
  if (path !== null && path !== "") return { kind: "file", path };
  return query.has(createKey) ? { kind: "createFile" } : { kind: "list" };
}

export function configFileLocation(target: ConfigFileTarget): string {
  const path = sectionPath("Config");
  if (target.kind === "list") return path;
  const query = new URLSearchParams(target.kind === "createFile" ? { [createKey]: "file" } : { [fileKey]: target.path });
  return `${path}?${query.toString()}`;
}
