import { sectionPath } from "./sectionRoute";
import type { BrowserLocation } from "./useSectionRoute";

// SnippetTarget は、Snippets の画面で開いているもの。URL に入れて、開くたびに履歴に1つ積むので、スマホで一覧の
// 代わりに出しているときも、「戻る」で一覧に戻れる。
export type SnippetTarget = { kind: "none" } | { kind: "new" } | { kind: "saved"; id: string };

const snippetKey = "snippet";
const newKey = "new";

export function parseSnippetLocation(location: BrowserLocation): SnippetTarget {
  const query = new URLSearchParams(location.search);
  const id = query.get(snippetKey);
  if (id !== null && id !== "") return { kind: "saved", id };
  return query.has(newKey) ? { kind: "new" } : { kind: "none" };
}

export function snippetLocation(target: SnippetTarget): string {
  const path = sectionPath("Snippets");
  if (target.kind === "none") return path;
  const query = new URLSearchParams(target.kind === "new" ? { [newKey]: "1" } : { [snippetKey]: target.id });
  return `${path}?${query.toString()}`;
}
