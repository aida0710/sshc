import type { Snippet, Startup } from "./api";

// StartupAssignment は、開いているスニペットから見た、接続先1つの自動実行の割り当て。1つの接続先に割り当てられる
// スニペットは1つなので、ほかのスニペットのものなら、割り当てるとそれが外れる。
export type StartupAssignment =
  | { kind: "none" }
  | { kind: "thisSnippet"; stale: boolean }
  | { kind: "otherSnippet"; name: string };

type StartupLibrary = { snippets: readonly Snippet[]; startup: readonly Startup[] };

export function startupAssignmentOf({ snippets, startup }: StartupLibrary, alias: string, snippetId: string): StartupAssignment {
  const assigned = startup.find((candidate) => candidate.alias === alias);
  if (assigned === undefined) return { kind: "none" };
  if (assigned.snippetId === snippetId) return { kind: "thisSnippet", stale: assigned.stale };
  const other = snippets.find((snippet) => snippet.id === assigned.snippetId);
  return { kind: "otherSnippet", name: other?.name ?? assigned.snippetId };
}

// startupAliasesOf は、スニペットを割り当ててある接続先。
export function startupAliasesOf(startup: readonly Startup[], snippetId: string): string[] {
  return startup.filter((assigned) => assigned.snippetId === snippetId).map((assigned) => assigned.alias);
}
