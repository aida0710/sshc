import { findPathLinks, withoutTrailingPunctuation } from "./pathLinks";

export type TerminalLinkMatch = {
  // A relative path is relative to the directory the program that printed it
  // works in; it is resolved when it is opened, not when it is found.
  kind: "url" | "path" | "relative-path";
  text: string;
  target: string;
  start: number;
  end: number;
};

export function isSafeHttpURL(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function modifierOpensLink(event: Pick<MouseEvent, "ctrlKey" | "metaKey">): boolean {
  return event.ctrlKey || event.metaKey;
}

// An OSC 8 link shows one text and opens another address. A modifier-click
// opens it at once only when the text names that same address; otherwise the
// address is shown first, so a program cannot dress one site up as another.
export function linkTextNamesTarget(link: Pick<TerminalLinkMatch, "text" | "target">): boolean {
  try {
    return new URL(link.text.trim()).href === new URL(link.target).href;
  } catch {
    return false;
  }
}

// visibleText is not replaced by the address when it is empty: text that could
// not be read names no address, so the address is shown before it opens.
export function osc8Link({ target, visibleText, start, end }: { target: string; visibleText: string; start: number; end: number }): TerminalLinkMatch | null {
  if (!isSafeHttpURL(target) || target.length > maxLinkLength) return null;
  return { kind: "url", text: visibleText, target, start, end };
}

const maxLinkLength = 4096;
const urlPattern = /https?:\/\/[^\s<>"'`]+/giu;
function overlaps(matches: TerminalLinkMatch[], start: number, end: number): boolean {
  return matches.some((match) => start < match.end && end > match.start);
}

export function findTerminalLinks(line: string, allowWindowsPaths = false): TerminalLinkMatch[] {
  const matches: TerminalLinkMatch[] = [];
  for (const found of line.matchAll(urlPattern)) {
    const original = found[0] ?? "";
    const text = withoutTrailingPunctuation(original, "url");
    const start = found.index ?? -1;
    if (start < 0 || text === "" || text.length > maxLinkLength) continue;
    matches.push({ kind: "url", text, target: text, start, end: start + text.length });
  }
  for (const match of findPathLinks(line, allowWindowsPaths)) {
    if (match.text.length > maxLinkLength || match.target.length > maxLinkLength || overlaps(matches, match.start, match.end)) continue;
    matches.push(match);
  }
  return matches.sort((left, right) => left.start - right.start || left.end - right.end);
}
