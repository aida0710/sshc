// AdvancedArea is how the 転送・その他 tab shows the Host block: as settings, or as its text (Raw).
export type AdvancedArea = "Settings" | "Raw";

export type ConnectionPanel = "Basic" | "Analysis" | "Advanced" | "Sshc";

export type ConnectionTarget = {
  path: string;
  alias: string;
  panel: ConnectionPanel;
  advanced: AdvancedArea;
};

// ConnectionForm は、一覧と並べて（スマホでは一覧の代わりに）開く、接続先そのものではない欄。URL に入れて、開くたびに
// 履歴に1つ積むので、スマホでも「戻る」で一覧に戻れる。
export type ConnectionForm = { kind: "newConnection" } | { kind: "group"; name: string };

export type ParsedConnectionLocation =
  | { kind: "redirect"; location: "/connections/servers" }
  | { kind: "invalid" }
  | {
      kind: "valid";
      target: ConnectionTarget | null;
      form: ConnectionForm | null;
    };

function safeRelativePath(path: string): boolean {
  if (path === "" || path.startsWith("/") || path.startsWith("~")) return false;
  if (path.includes("\0") || path.includes("\\")) return false;
  return path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function safeAlias(alias: string): boolean {
  return alias !== "" && !/[\p{Cc}]/u.test(alias);
}

const panelSlugs: Record<ConnectionPanel, string> = {
  Basic: "basic",
  Analysis: "analysis",
  Advanced: "advanced",
  Sshc: "sshc",
};

const panelsBySlug = new Map(
  Object.entries(panelSlugs).map(([panel, slug]) => [slug, panel as ConnectionPanel]),
);

// The settings are what the tab shows unless the URL asks for the text.
const rawSlug = "raw";

const newConnectionKey = "new";
const groupKey = "group";

const allowedQueryKeys = new Set(["path", "host", "panel", "advanced", newConnectionKey, groupKey]);

function hasOnlyUniqueAllowedKeys(query: URLSearchParams): boolean {
  const seen = new Set<string>();
  for (const key of query.keys()) {
    if (!allowedQueryKeys.has(key) || seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

function parseTarget(query: URLSearchParams): ConnectionTarget | null | false {
  const path = query.get("path");
  const alias = query.get("host");
  const panelSlug = query.get("panel");
  const advancedSlug = query.get("advanced");
  if (path === null && alias === null && panelSlug === null && advancedSlug === null) return null;
  if (
    path === null ||
    alias === null ||
    panelSlug === null ||
    !safeRelativePath(path) ||
    !safeAlias(alias)
  ) {
    return false;
  }
  const panel = panelsBySlug.get(panelSlug);
  if (panel === undefined) return false;
  if (advancedSlug === null) return { path, alias, panel, advanced: "Settings" };
  return panel === "Advanced" && advancedSlug === rawSlug ? { path, alias, panel, advanced: "Raw" } : false;
}

// parseForm は、欄を開く URL を読む。接続先を開く URL と、2つの欄を同時に開く URL は、どちらとも読めないので false。
function parseForm(query: URLSearchParams): ConnectionForm | null | false {
  const group = query.get(groupKey);
  if (group === null && !query.has(newConnectionKey)) return null;
  if ([...query.keys()].length !== 1 || group === "") return false;
  return group === null ? { kind: "newConnection" } : { kind: "group", name: group };
}

export function parseConnectionLocation(location: {
  pathname: string;
  search: string;
}): ParsedConnectionLocation {
  if (location.pathname === "/connections") {
    return { kind: "redirect", location: "/connections/servers" };
  }
  const query = new URLSearchParams(location.search);
  if (!hasOnlyUniqueAllowedKeys(query)) return { kind: "invalid" };
  const form = parseForm(query);
  const target = form === null ? parseTarget(query) : null;
  if (location.pathname !== "/connections/servers" || target === false || form === false) return { kind: "invalid" };
  return { kind: "valid", target, form };
}

export function connectionLocation(target: ConnectionTarget | null): string {
  const query = new URLSearchParams();
  if (target === null) {
    return "/connections/servers";
  }
  if (!safeRelativePath(target.path) || !safeAlias(target.alias)) {
    throw new Error("Unsafe connection target");
  }
  query.set("path", target.path);
  query.set("host", target.alias);
  query.set("panel", panelSlugs[target.panel]);
  if (target.panel === "Advanced" && target.advanced === "Raw") {
    query.set("advanced", rawSlug);
  }
  return `/connections/servers?${query.toString()}`;
}

export function connectionFormLocation(form: ConnectionForm): string {
  const query = new URLSearchParams(form.kind === "group" ? { [groupKey]: form.name } : { [newConnectionKey]: "1" });
  return `${connectionLocation(null)}?${query.toString()}`;
}
